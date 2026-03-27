// TRC-20 transfer (USDT)
interface TronTrc20Transfer {
  transaction_id: string;
  block_ts: number; // Unix timestamp in milliseconds
  from_address: string;
  to_address: string;
  quant: string; // Amount in smallest unit (6 decimals for USDT)
  tokenInfo?: {
    tokenAbbr?: string;
  };
}

interface TronTrc20Response {
  token_transfers: TronTrc20Transfer[];
  rangeTotal?: number;
}

// Native TRX transfer (actual TronScan API field names)
interface TronNativeTransfer {
  hash: string;
  block_timestamp: number; // Unix timestamp in milliseconds
  from: string;
  to: string;
  amount: string; // Amount in SUN as string (1 TRX = 1,000,000 SUN)
  direction: number; // 1 = incoming, 2 = outgoing
  contract_ret?: string;
}

interface TronNativeResponse {
  data: TronNativeTransfer[];
  rangeTotal?: number;
}

export interface TronParsedTransaction {
  hash: string;
  date: string; // YYYY-MM-DD
  type: 'send' | 'receive';
  asset: string; // 'USDT' or 'TRX'
  amount: string; // Human-readable decimal
  sender: string;
  recipient: string;
}

export class TronClient {
  private apiKey: string;
  private baseUrl = 'https://apilist.tronscanapi.com/api';

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  private get headers() {
    return {
      'TRON-PRO-API-KEY': this.apiKey,
      'Accept': 'application/json',
    };
  }

  /**
   * Fetch USDT (TRC-20) transactions for a wallet
   */
  async getUsdtTransactions(
    walletAddress: string,
    startDate: string,
  ): Promise<TronParsedTransaction[]> {
    const results: TronParsedTransaction[] = [];
    const seenHashes = new Set<string>();
    const startTimestamp = new Date(startDate + 'T00:00:00Z').getTime();

    // Fetch incoming and outgoing separately
    for (const direction of ['in', 'out'] as const) {
      const paramKey = direction === 'in' ? 'toAddress' : 'fromAddress';
      let start = 0;
      const pageSize = 50;
      let hasMore = true;

      while (hasMore) {
        const url = `${this.baseUrl}/token_trc20/transfers?limit=${pageSize}&start=${start}&sort=-timestamp&${paramKey}=${walletAddress}`;

        const response = await fetch(url, {
          headers: this.headers,
          signal: AbortSignal.timeout(30000),
        });

        if (response.status === 429) {
          await new Promise((r) => setTimeout(r, 30000));
          continue; // Retry
        }

        if (!response.ok) {
          throw new Error(`TronScan API error ${response.status}`);
        }

        const data = (await response.json()) as TronTrc20Response;
        const txs = data.token_transfers || [];

        if (txs.length === 0) {
          hasMore = false;
          break;
        }

        for (const tx of txs) {
          // Only USDT
          if (tx.tokenInfo?.tokenAbbr !== 'USDT') continue;

          // Skip if no timestamp
          if (!tx.block_ts) continue;

          // Date check
          if (tx.block_ts < startTimestamp) {
            hasMore = false;
            break;
          }

          if (seenHashes.has(tx.transaction_id)) continue;
          seenHashes.add(tx.transaction_id);

          const date = new Date(tx.block_ts).toISOString().split('T')[0];
          const amount = (parseFloat(tx.quant) / 1e6).toString();

          results.push({
            hash: tx.transaction_id,
            date,
            type: direction === 'in' ? 'receive' : 'send',
            asset: 'USDT',
            amount,
            sender: tx.from_address,
            recipient: tx.to_address,
          });
        }

        start += pageSize;

        if (hasMore) {
          await new Promise((r) => setTimeout(r, 1200));
        }
      }
    }

    return results;
  }

  /**
   * Fetch native TRX transactions for a wallet
   */
  async getTrxTransactions(
    walletAddress: string,
    startDate: string,
  ): Promise<TronParsedTransaction[]> {
    const results: TronParsedTransaction[] = [];
    const seenHashes = new Set<string>();
    const startTimestamp = new Date(startDate + 'T00:00:00Z').getTime();

    console.log('[TronClient] getTrxTransactions', { walletAddress, startDate, startTimestamp });

    let start = 0;
    const pageSize = 50;
    let hasMore = true;

    while (hasMore) {
      const url = `${this.baseUrl}/transfer/trx?address=${walletAddress}&start=${start}&limit=${pageSize}&sort=-timestamp`;
      console.log('[TronClient] Fetching TRX:', url);

      const response = await fetch(url, {
        headers: this.headers,
        signal: AbortSignal.timeout(30000),
      });

      if (response.status === 429) {
        console.log('[TronClient] Rate limited, waiting 30s');
        await new Promise((r) => setTimeout(r, 30000));
        continue;
      }

      if (!response.ok) {
        const errBody = await response.text();
        console.error('[TronClient] API error', response.status, errBody.substring(0, 500));
        throw new Error(`TronScan API error ${response.status}`);
      }

      const rawJson = await response.json();
      console.log('[TronClient] Response keys:', Object.keys(rawJson), 'data length:', Array.isArray(rawJson.data) ? rawJson.data.length : 'not array');
      if (Array.isArray(rawJson.data) && rawJson.data.length > 0) {
        console.log('[TronClient] First item keys:', Object.keys(rawJson.data[0]));
        console.log('[TronClient] First item sample:', JSON.stringify(rawJson.data[0]).substring(0, 500));
      }

      const data = rawJson as TronNativeResponse;
      const txs = data.data || [];

      if (txs.length === 0) {
        console.log('[TronClient] No TRX transfers found, stopping');
        hasMore = false;
        break;
      }

      for (const tx of txs) {
        // Skip failed transactions
        if (tx.contract_ret && tx.contract_ret !== 'SUCCESS') continue;

        // Skip if no timestamp
        if (!tx.block_timestamp) continue;

        if (tx.block_timestamp < startTimestamp) {
          hasMore = false;
          break;
        }

        if (!tx.hash) continue;
        if (seenHashes.has(tx.hash)) continue;
        seenHashes.add(tx.hash);

        const date = new Date(tx.block_timestamp).toISOString().split('T')[0];
        const amount = (parseFloat(tx.amount) / 1e6).toString(); // SUN to TRX
        const isIncoming = tx.to.toLowerCase() === walletAddress.toLowerCase();

        results.push({
          hash: tx.hash,
          date,
          type: isIncoming ? 'receive' : 'send',
          asset: 'TRX',
          amount,
          sender: tx.from,
          recipient: tx.to,
        });
      }

      start += pageSize;

      if (hasMore) {
        await new Promise((r) => setTimeout(r, 1200));
      }
    }

    return results;
  }

  formatAddress(address: string): string {
    if (address.length <= 10) return address;
    return `${address.substring(0, 6)}...${address.substring(address.length - 4)}`;
  }
}
