export interface AspireTransaction {
  id: string;
  account_id: string;
  datetime: string; // ISO 8601
  amount: number; // Amount in cents (100 = 1.00)
  currency_code: string;
  type: string;
  status: string;
  reference: string | null;
  counterparty_name: string | null;
  balance: number;
  additional_info?: {
    spend_category?: string;
    card_number?: string;
  };
}

interface AspireResponse {
  data: AspireTransaction[];
  metadata?: {
    total: number;
    per_page?: number;
    current_page?: number;
    next_page_url?: string;
  };
}

interface TokenCache {
  access_token: string | null;
  expires_at: number | null;
}

const API_BASE = 'https://api.aspireapp.com/public/v1';

let tokenCache: TokenCache = { access_token: null, expires_at: null };

async function getAccessToken(clientId: string, clientSecret: string): Promise<string> {
  if (tokenCache.access_token && tokenCache.expires_at && Date.now() < tokenCache.expires_at) {
    return tokenCache.access_token;
  }

  console.log('[Aspire] Getting new access token...');
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Aspire auth failed: ${response.status} - ${errorText}`);
  }

  const data = await response.json();
  const expiresIn = parseInt(data.expires_in) * 1000;

  tokenCache = {
    access_token: data.access_token,
    expires_at: Date.now() + expiresIn - 60000, // 1 min safety margin
  };

  console.log(`[Aspire] Token cached, expires in ${Math.round(expiresIn / 1000)}s`);
  return data.access_token;
}

async function fetchPage(
  accessToken: string,
  aspireAccountId: string,
  startDate: string,
  page: number = 1,
): Promise<AspireResponse> {
  const url = new URL(`${API_BASE}/transactions`);
  url.searchParams.set('account_id', aspireAccountId);
  // Aspire requires ISO 8601 format: Y-m-d\TH:i:s\Z
  const formattedDate = startDate.includes('T') ? startDate : `${startDate}T00:00:00Z`;
  url.searchParams.set('start_date', formattedDate);
  url.searchParams.set('page', page.toString());

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 60000);
  let response: Response;
  try {
    response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Aspire API error: ${response.status} - ${errorText.substring(0, 200)}`);
  }

  return (await response.json()) as AspireResponse;
}

export async function getAspireTransactions(
  clientId: string,
  clientSecret: string,
  aspireAccountId: string,
  startDate: string,
): Promise<AspireTransaction[]> {
  const accessToken = await getAccessToken(clientId, clientSecret);

  const firstPage = await fetchPage(accessToken, aspireAccountId, startDate, 1);
  console.log(`[Aspire] First page loaded, total: ${firstPage.metadata?.total || firstPage.data.length}`);

  if (!firstPage.metadata?.next_page_url) {
    return firstPage.data || [];
  }

  const allTransactions = [...(firstPage.data || [])];
  const totalPages =
    firstPage.metadata?.total && firstPage.metadata?.per_page
      ? Math.ceil(firstPage.metadata.total / firstPage.metadata.per_page)
      : 1;

  let currentPage = 2;
  while (currentPage <= totalPages) {
    try {
      const pageData = await fetchPage(accessToken, aspireAccountId, startDate, currentPage);
      allTransactions.push(...(pageData.data || []));
      currentPage++;
      await new Promise((r) => setTimeout(r, 100));
    } catch (error) {
      console.error(`[Aspire] Error fetching page ${currentPage}:`, error);
      break;
    }
  }

  console.log(`[Aspire] Fetched ${allTransactions.length} total transactions`);
  return allTransactions;
}

export function cleanCounterpartyName(name: string | null): string | null {
  if (!name) return null;
  if (name.startsWith('FACEBK')) return 'FACEBK';
  return name;
}
