import * as crypto from 'crypto';
import * as fs from 'fs';

interface JwtHeader {
  typ: string;
  alg: string;
  kid: string;
}

interface JwtPayload {
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

export interface EnableBankingTransaction {
  entry_reference?: string;
  transaction_id?: string;
  transaction_amount?: { amount: string; currency: string };
  credit_debit_indicator?: 'CRDT' | 'DBIT';
  status: 'BOOK' | 'PDNG';
  booking_date?: string;
  value_date?: string;
  transaction_date?: string;
  creditor?: { name?: string };
  creditor_account?: { identification?: string; scheme_name?: string };
  debtor?: { name?: string };
  debtor_account?: { identification?: string; scheme_name?: string };
  remittance_information?: string[];
  bank_transaction_code?: { description?: string; code?: string; sub_code?: string };
  merchant_category_code?: string;
  balance_after_transaction?: { amount: string; currency: string };
  note?: string;
  reference_number?: string;
}

export interface EnableBankingAccount {
  uid: string;
  identification_hash?: string;
  account_id?: { iban?: string };
  name?: string;
  currency?: string;
  cash_account_type?: string;
}

export interface ASPSP {
  name: string;
  country: string;
  logo: string;
  psu_types: string[];
  auth_methods: { name: string; environment: string; approach: string }[];
  maximum_consent_validity: number;
  beta: boolean;
  bic?: string;
}

export class EnableBankingClient {
  private appId: string;
  private privateKey: string;
  private baseUrl = 'https://api.enablebanking.com';

  constructor(appId: string, privateKeyPem: string) {
    this.appId = appId;
    this.privateKey = privateKeyPem;
  }

  private generateJwt(): string {
    const now = Math.floor(Date.now() / 1000);
    const header: JwtHeader = { typ: 'JWT', alg: 'RS256', kid: this.appId };
    const payload: JwtPayload = {
      iss: 'enablebanking.com',
      aud: 'api.enablebanking.com',
      iat: now,
      exp: now + 3600,
    };

    const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signingInput = `${encodedHeader}.${encodedPayload}`;

    const sign = crypto.createSign('RSA-SHA256');
    sign.update(signingInput);
    const signature = sign.sign(this.privateKey, 'base64url');

    return `${signingInput}.${signature}`;
  }

  private async request(method: string, path: string, body?: unknown): Promise<any> {
    const jwt = this.generateJwt();
    const url = `${this.baseUrl}${path}`;

    const options: RequestInit = {
      method,
      headers: {
        'Authorization': `Bearer ${jwt}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      signal: AbortSignal.timeout(30000),
    };

    if (body) {
      options.body = JSON.stringify(body);
    }

    const response = await fetch(url, options);

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Enable Banking API ${response.status}: ${errorText.substring(0, 500)}`);
    }

    return response.json();
  }

  /** List available banks for a country */
  async getAspsps(country: string, psuType: string = 'personal'): Promise<ASPSP[]> {
    const data = await this.request('GET', `/aspsps?country=${country}&psu_type=${psuType}`);
    return data.aspsps || [];
  }

  /** Start bank authorization — returns URL to redirect user to */
  async startAuth(
    bankName: string,
    bankCountry: string,
    redirectUrl: string,
    state: string,
    validUntilDays: number = 90,
    psuType: string = 'personal',
  ): Promise<{ url: string; authorization_id: string }> {
    const validUntil = new Date(Date.now() + validUntilDays * 24 * 60 * 60 * 1000).toISOString();
    return this.request('POST', '/auth', {
      access: {
        valid_until: validUntil,
      },
      aspsp: { name: bankName, country: bankCountry },
      state,
      redirect_url: redirectUrl,
      psu_type: psuType,
    });
  }

  /** Exchange authorization code for a session */
  async createSession(code: string): Promise<{
    session_id: string;
    accounts: EnableBankingAccount[];
    aspsp: { name: string; country: string };
    access: { valid_until: string };
  }> {
    return this.request('POST', '/sessions', { code });
  }

  /** Get session info */
  async getSession(sessionId: string): Promise<{
    status: string;
    access: { valid_until: string };
    accounts: string[];
    aspsp: { name: string; country: string };
  }> {
    return this.request('GET', `/sessions/${sessionId}`);
  }

  /** Delete session (revoke consent) */
  async deleteSession(sessionId: string): Promise<void> {
    await this.request('DELETE', `/sessions/${sessionId}`);
  }

  /** Fetch transactions for an account with pagination */
  async getTransactions(
    accountUid: string,
    dateFrom?: string,
    dateTo?: string,
  ): Promise<EnableBankingTransaction[]> {
    const allTxns: EnableBankingTransaction[] = [];
    let continuationKey: string | undefined;

    for (let page = 0; page < 100; page++) {
      let path = `/accounts/${accountUid}/transactions?`;
      if (dateFrom) path += `date_from=${dateFrom}&`;
      if (dateTo) path += `date_to=${dateTo}&`;
      if (continuationKey) path += `continuation_key=${encodeURIComponent(continuationKey)}&`;

      const data = await this.request('GET', path);
      const txns = data.transactions || [];
      allTxns.push(...txns);

      continuationKey = data.continuation_key;
      if (!continuationKey || txns.length === 0) break;

      // Rate limit: avoid hammering the API
      await new Promise((r) => setTimeout(r, 500));
    }

    return allTxns;
  }

  /** Get account balances */
  async getBalances(accountUid: string): Promise<any> {
    return this.request('GET', `/accounts/${accountUid}/balances`);
  }
}

/** Load Enable Banking client from env */
export function createEnableBankingClient(): EnableBankingClient {
  const appId = process.env.ENABLEBANKING_APP_ID;
  if (!appId) throw new Error('ENABLEBANKING_APP_ID not set');

  const keyPath = process.env.ENABLEBANKING_PRIVATE_KEY_PATH;
  const keyEnv = process.env.ENABLEBANKING_PRIVATE_KEY;

  let privateKey: string;
  if (keyEnv) {
    privateKey = keyEnv.replace(/\\n/g, '\n');
  } else if (keyPath) {
    privateKey = fs.readFileSync(keyPath, 'utf-8');
  } else {
    throw new Error('ENABLEBANKING_PRIVATE_KEY or ENABLEBANKING_PRIVATE_KEY_PATH not set');
  }

  return new EnableBankingClient(appId, privateKey);
}
