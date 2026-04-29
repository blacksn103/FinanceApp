interface ZerionTransfer {
  fungible_info?: {
    symbol?: string;
    flags?: {
      verified?: boolean;
    };
  };
  nft_info?: {
    flags?: {
      is_spam?: boolean;
    };
  };
  quantity?: {
    numeric?: string;
  };
  sender?: string;
  recipient?: string;
}

interface ZerionTransaction {
  id: string;
  attributes: {
    operation_type?: string;
    mined_at?: string;
    submitted_at?: string;
    hash?: string;
    transfers?: ZerionTransfer[];
  };
  relationships?: {
    chain?: {
      data?: {
        id?: string;
      };
    };
  };
}

interface ZerionResponse {
  data: ZerionTransaction[];
  links?: {
    next?: string;
  };
}

export interface ZerionParsedTransaction {
  hash: string;
  date: string; // YYYY-MM-DD
  type: 'send' | 'receive';
  asset: string;
  amount: string;
  sender: string;
  recipient: string;
  chain: string;
}

const ALLOWED_CHAINS = [
  'polygon',
  'binance-smart-chain',
  'ethereum',
  'arbitrum',
  'solana',
  'base',
];

function normalizeTokenSymbol(symbol: string): string {
  if (!symbol) return '';
  return symbol
    .normalize('NFKD')
    .replace(/[^\x00-\x7F]/g, '')
    .toUpperCase()
    .trim();
}

export class ZerionClient {
  private apiKey: string;
  private baseUrl = 'https://api.zerion.io/v1';

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async getWalletTransactions(
    walletAddress: string,
    legitimateAssets: string[],
    startDate: string,
    isKnownTxHash?: (hash: string) => boolean,
  ): Promise<ZerionParsedTransaction[]> {
    const results: ZerionParsedTransaction[] = [];
    const seenHashes = new Set<string>();

    // EVM addresses lowercase, Solana keep original case
    const normalizedAddress = walletAddress.startsWith('0x')
      ? walletAddress.toLowerCase()
      : walletAddress;

    let nextUrl: string | null = `${this.baseUrl}/wallets/${normalizedAddress}/transactions/`;
    const startDateTime = new Date(startDate + 'T00:00:00Z').getTime();

    const headers = {
      'Authorization': 'Basic ' + Buffer.from(this.apiKey + ':').toString('base64'),
      'Accept': 'application/json',
    };

    let pageCount = 0;
    const maxPages = 100;

    while (nextUrl && pageCount < maxPages) {
      pageCount++;

      let response: Response | null = null;
      let attempt = 0;
      const maxAttempts = 5;
      while (attempt < maxAttempts) {
        response = await fetch(nextUrl!, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(30000),
        });

        if (response.status === 429) {
          const remaining = response.headers.get('ratelimit-remaining');
          const resetSec = response.headers.get('ratelimit-reset');
          const retryAfter = response.headers.get('retry-after');

          // Daily quota exhausted — don't waste time retrying
          if (remaining === '0' && resetSec && Number(resetSec) > 600) {
            const hours = (Number(resetSec) / 3600).toFixed(1);
            throw new Error(`Zerion daily quota exhausted, resets in ~${hours}h`);
          }

          const waitSec = retryAfter && isFinite(Number(retryAfter))
            ? Math.min(Number(retryAfter), 300)
            : Math.min(30 * Math.pow(2, attempt), 300);
          console.log(`[zerion] Rate limited, waiting ${waitSec}s (attempt ${attempt + 1}/${maxAttempts})`);
          await new Promise((resolve) => setTimeout(resolve, waitSec * 1000));
          attempt++;
          continue;
        }
        break;
      }

      if (!response!.ok) {
        const errorText = await response!.text();
        throw new Error(`Zerion API error ${response!.status}: ${errorText.substring(0, 200)}`);
      }

      const data = (await response.json()) as ZerionResponse;
      const txList = Array.isArray(data.data) ? data.data : [];

      let caughtUp = false;
      for (const tx of txList) {
        const attrs = tx.attributes;
        const hash = attrs.hash || '';

        // Stop early if we've reached previously-synced territory
        if (isKnownTxHash && hash && isKnownTxHash(hash)) {
          caughtUp = true;
          break;
        }

        const type = attrs.operation_type;
        if (!type || !['send', 'receive'].includes(type)) continue;

        // Check chain
        const chainId = tx.relationships?.chain?.data?.id || '';
        if (!ALLOWED_CHAINS.includes(chainId)) continue;

        // Parse date
        const rawDate = attrs.mined_at || attrs.submitted_at || '';
        if (!rawDate) continue;

        const dateString = rawDate.split('T')[0];
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateString)) continue;

        // Check if before start date → stop pagination
        const txDateTime = new Date(dateString + 'T00:00:00Z').getTime();
        if (txDateTime < startDateTime) {
          caughtUp = true;
          break;
        }

        // Find valid transfer
        const transfers = attrs.transfers || [];
        let validTransfer: (ZerionTransfer & { asset: string }) | null = null;

        for (const tr of transfers) {
          const rawAsset = tr.fungible_info?.symbol || '';
          const asset = normalizeTokenSymbol(rawAsset);
          const isSpam = tr.nft_info?.flags?.is_spam || false;
          const isVerified = tr.fungible_info?.flags?.verified === true;

          if (!legitimateAssets.includes(asset)) continue;
          if (isSpam) continue;
          if (!isVerified) continue;

          validTransfer = { ...tr, asset };
          break;
        }

        if (!validTransfer) continue;

        if (seenHashes.has(hash)) continue;
        seenHashes.add(hash);

        results.push({
          hash,
          date: dateString,
          type: type as 'send' | 'receive',
          asset: validTransfer.asset,
          amount: validTransfer.quantity?.numeric || '0',
          sender: validTransfer.sender || '',
          recipient: validTransfer.recipient || '',
          chain: chainId,
        });
      }

      if (caughtUp) {
        nextUrl = null;
        break;
      }

      nextUrl = data.links?.next || null;

      if (nextUrl) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }

    return results;
  }
}
