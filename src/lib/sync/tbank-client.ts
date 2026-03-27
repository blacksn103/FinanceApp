const API_BASE = 'https://business.tbank.ru/openapi/api';

// Currency code mapping: ISO 4217 numeric -> alphabetic
const CURRENCY_MAP: Record<string, string> = {
  '643': 'RUB',
  '840': 'USD',
  '826': 'GBP',
  '978': 'EUR',
};

export interface TbankCounterParty {
  account: string;
  inn?: string;
  kpp?: string;
  name: string;
  bankName: string;
  bankBic: string;
  corrAccount: string;
}

export interface TbankMerchant {
  name: string;
  city: string;
  country: string;
}

export interface TbankOperation {
  operationDate: string; // ISO 8601
  operationId: string;
  operationStatus: string; // "Transaction", "Authorization"
  accountNumber: string;
  bic: string;
  typeOfOperation: string; // "Debit", "Credit"
  category: string; // "cardOperation", "paymentOrder", etc.
  trxnPostDate?: string;
  authorizationDate?: string;
  drawDate?: string;
  chargeDate?: string;
  docDate?: string;
  documentNumber?: string;
  payVo?: string;
  vo?: string;
  priority?: number;
  operationAmount: number;
  operationCurrencyDigitalCode: string;
  accountAmount: number;
  accountCurrencyDigitalCode: string;
  rubleAmount?: number;
  description: string;
  payPurpose?: string;
  payer?: TbankCounterParty;
  receiver?: TbankCounterParty;
  counterParty?: TbankCounterParty;
  cardNumber?: string;
  ucid?: number;
  mcc?: string;
  merch?: TbankMerchant;
  authCode?: string;
  rrn?: string;
  acquirerId?: string;
}

interface TbankStatementResponse {
  operations: TbankOperation[];
  nextCursor?: string;
  balances?: {
    incoming?: number;
    outgoing?: number;
  };
}

export class TbankClient {
  private token: string;

  constructor(token: string) {
    this.token = token;
  }

  private get headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }

  async getStatement(
    accountNumber: string,
    from: string, // ISO 8601: 2026-01-01T00:00:00Z
    to?: string,
    limit = 1000,
    cursor?: string,
    operationStatus: 'All' | 'Authorization' | 'Transaction' = 'Transaction',
    withBalances = false,
  ): Promise<TbankStatementResponse> {
    const url = new URL(`${API_BASE}/v1/statement`);
    url.searchParams.set('accountNumber', accountNumber);
    url.searchParams.set('from', from);
    if (to) url.searchParams.set('to', to);
    url.searchParams.set('limit', limit.toString());
    if (cursor) url.searchParams.set('cursor', cursor);
    url.searchParams.set('operationStatus', operationStatus);
    if (withBalances) url.searchParams.set('withBalances', 'true');

    const res = await fetch(url.toString(), { headers: this.headers });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`TBank API error: ${res.status} - ${errText.substring(0, 200)}`);
    }

    return (await res.json()) as TbankStatementResponse;
  }

  async getAllOperations(
    accountNumber: string,
    from: string,
    to?: string,
  ): Promise<TbankOperation[]> {
    const all: TbankOperation[] = [];
    let cursor: string | undefined;
    let page = 1;

    do {
      console.log(`[TBank] Fetching page ${page}...`);
      const response = await this.getStatement(
        accountNumber,
        from,
        to,
        1000,
        cursor,
        'Transaction',
        page === 1,
      );

      if (response.operations?.length > 0) {
        all.push(...response.operations);
      }

      cursor = response.nextCursor;
      page++;

      if (cursor) {
        await new Promise((r) => setTimeout(r, 100));
      }
    } while (cursor);

    console.log(`[TBank] Fetched ${all.length} operations total`);
    return all;
  }

  /** ISO 4217 numeric → alphabetic */
  static getCurrencyCode(numericCode: string): string {
    return CURRENCY_MAP[numericCode] || numericCode;
  }

  /** ISO 8601 → YYYY-MM-DD */
  static normalizeDate(tbankDateTime: string): string {
    return tbankDateTime.split('T')[0];
  }

  /** Extract payee name from operation */
  static getPayeeName(op: TbankOperation): string | null {
    if (op.typeOfOperation === 'Debit') {
      if (op.merch?.name) return op.merch.name;
      if (op.receiver?.name) return op.receiver.name;
      if (op.counterParty?.name) return op.counterParty.name;
    }
    if (op.typeOfOperation === 'Credit') {
      if (op.payer?.name) return op.payer.name;
      if (op.counterParty?.name) return op.counterParty.name;
    }
    // Fallback: parse from description
    if (op.description) {
      const match = op.description.match(/(?:Оплата в|Перевод от|Поступление от)\s+([^.]+)/i);
      if (match?.[1]) return match[1].trim();
    }
    return null;
  }

  /** Format memo from operation */
  static formatMemo(op: TbankOperation): string {
    const parts: string[] = [];
    if (op.description) parts.push(op.description);
    const currency = TbankClient.getCurrencyCode(op.accountCurrencyDigitalCode);
    if (currency === 'RUB') {
      const amount = op.accountAmount.toLocaleString('ru-RU', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      parts.push(`${amount} ₽`);
    }
    if (op.cardNumber && !op.description?.includes(op.cardNumber)) {
      parts.push(`Card ${op.cardNumber}`);
    }
    return parts.join(' | ').substring(0, 500);
  }
}
