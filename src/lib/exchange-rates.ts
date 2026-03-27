import { db } from '@/db';
import { exchangeRates } from '@/db/schema';
import { eq, and, sql } from 'drizzle-orm';

/**
 * Get all exchange rates for a given month, keyed by target currency.
 * Base currency is EUR (ECB default). Returns rates like { "USD": 1.08, "GBP": 0.86, "EUR": 1 }
 */
export async function getRatesForMonth(month: string): Promise<Record<string, number>> {
  let rates = await db
    .select()
    .from(exchangeRates)
    .where(eq(exchangeRates.month, month));

  // Fallback: if no rates for requested month, use the nearest available month
  if (rates.length === 0) {
    const [nearest] = await db
      .select()
      .from(exchangeRates)
      .orderBy(sql`ABS(EXTRACT(EPOCH FROM (${exchangeRates.month} || '-01')::date) - EXTRACT(EPOCH FROM (${month} || '-01')::date))`)
      .limit(1);
    if (nearest) {
      rates = await db
        .select()
        .from(exchangeRates)
        .where(eq(exchangeRates.month, nearest.month));
    }
  }

  const rateMap: Record<string, number> = {};
  for (const r of rates) {
    rateMap[r.targetCurrency] = r.rate;
  }
  // Base currency is always 1
  if (rates.length > 0) {
    rateMap[rates[0].baseCurrency] = 1;
  }
  return rateMap;
}

/**
 * Convert an amount from one currency to another using stored rates.
 * Rates are stored with EUR as base. To convert USD -> GBP:
 *   amount_in_EUR = amount_USD / rate_USD
 *   amount_in_GBP = amount_in_EUR * rate_GBP
 */
export function convertCurrency(
  amountCents: number,
  fromCurrency: string,
  toCurrency: string,
  rates: Record<string, number>,
): number {
  if (fromCurrency === toCurrency) return amountCents;
  const fromRate = rates[fromCurrency];
  const toRate = rates[toCurrency];
  if (!fromRate || !toRate) return amountCents; // fallback: no conversion
  return Math.round(amountCents / fromRate * toRate);
}

/**
 * Fetch latest fiat rates from ECB via Frankfurter API — free, no API key.
 * Returns rates with EUR as base. Note: RUB is not supported by ECB since 2022.
 */
export async function fetchECBRates(): Promise<Record<string, number>> {
  const supported = ['USD', 'GBP', 'SGD', 'CNY'];
  const res = await fetch(
    `https://api.frankfurter.app/latest?to=${supported.join(',')}`,
  );
  if (!res.ok) throw new Error('Failed to fetch ECB rates');
  const data = await res.json();
  return data.rates as Record<string, number>;
}

/**
 * Fetch RUB rate from Central Bank of Russia XML API.
 * Returns { RUB: rate } where rate = how many RUB per 1 EUR.
 */
export async function fetchCBRRate(): Promise<Record<string, number>> {
  try {
    const res = await fetch('https://www.cbr.ru/scripts/XML_daily.asp');
    if (!res.ok) throw new Error('CBR API failed');
    const text = await res.text();

    // Parse EUR entry: <Valute ID="R01239">...<CharCode>EUR</CharCode><Nominal>1</Nominal><Value>95,1234</Value>...</Valute>
    const eurMatch = text.match(/<Valute[^>]*>[\s\S]*?<CharCode>EUR<\/CharCode>[\s\S]*?<Nominal>(\d+)<\/Nominal>[\s\S]*?<Value>([\d,]+)<\/Value>[\s\S]*?<\/Valute>/);
    if (!eurMatch) throw new Error('EUR not found in CBR response');

    const nominal = parseInt(eurMatch[1], 10);
    const value = parseFloat(eurMatch[2].replace(',', '.'));
    const rubPerEur = value / nominal;

    return { RUB: rubPerEur };
  } catch (e) {
    console.error('Failed to fetch CBR rate:', e);
    return {};
  }
}

/**
 * Fetch crypto rates from CoinGecko API — free, no API key required.
 * Returns rates with EUR as base: { BTC: 0.00001x, ETH: 0.000xx, TON: x.x, POL: x.x }
 * Rate = how many coins per 1 EUR (inverse of price).
 */
export async function fetchCryptoRates(): Promise<Record<string, number>> {
  const coinIds: Record<string, string> = {
    BTC: 'bitcoin',
    ETH: 'ethereum',
    TON: 'the-open-network',
    POL: 'polygon-ecosystem-token',
    TRX: 'tron',
  };

  try {
    const ids = Object.values(coinIds).join(',');
    const res = await fetch(
      `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=eur`,
    );
    if (!res.ok) throw new Error('CoinGecko API failed');
    const data = await res.json();

    const rates: Record<string, number> = {};
    for (const [symbol, coinId] of Object.entries(coinIds)) {
      const priceInEur = data[coinId]?.eur;
      if (priceInEur && priceInEur > 0) {
        // Rate = how many coins per 1 EUR (inverse of price)
        rates[symbol] = 1 / priceInEur;
      }
    }
    return rates;
  } catch (e) {
    console.error('Failed to fetch crypto rates:', e);
    return {};
  }
}

/**
 * Upsert a single rate into the database.
 */
async function upsertRate(month: string, targetCurrency: string, rate: number, source: string) {
  const existing = await db
    .select()
    .from(exchangeRates)
    .where(and(
      eq(exchangeRates.month, month),
      eq(exchangeRates.baseCurrency, 'EUR'),
      eq(exchangeRates.targetCurrency, targetCurrency),
    ))
    .limit(1);

  if (existing.length > 0) {
    await db
      .update(exchangeRates)
      .set({ rate, updatedAt: new Date(), source })
      .where(eq(exchangeRates.id, existing[0].id));
  } else {
    await db
      .insert(exchangeRates)
      .values({ month, baseCurrency: 'EUR', targetCurrency, rate, source });
  }
}

/**
 * Fetch and save all rates for a given month:
 * - ECB fiat rates (USD, GBP, SGD)
 * - CBR rate (RUB)
 * - CoinGecko crypto rates (BTC, ETH, TON, POL)
 */
export async function updateRatesForMonth(month: string): Promise<void> {
  // Fetch all sources in parallel — use allSettled so one failure doesn't block others
  const [ecbResult, cbrResult, cryptoResult] = await Promise.allSettled([
    fetchECBRates(),
    fetchCBRRate(),
    fetchCryptoRates(),
  ]);

  const ecbRates = ecbResult.status === 'fulfilled' ? ecbResult.value : {};
  const cbrRates = cbrResult.status === 'fulfilled' ? cbrResult.value : {};
  const cryptoRates = cryptoResult.status === 'fulfilled' ? cryptoResult.value : {};

  if (ecbResult.status === 'rejected') console.error('ECB fetch failed:', ecbResult.reason);
  if (cbrResult.status === 'rejected') console.error('CBR fetch failed:', cbrResult.reason);
  if (cryptoResult.status === 'rejected') console.error('CoinGecko fetch failed:', cryptoResult.reason);

  // Save ECB rates
  for (const [currency, rate] of Object.entries(ecbRates)) {
    await upsertRate(month, currency, rate, 'ecb');
  }

  // Save CBR rates
  for (const [currency, rate] of Object.entries(cbrRates)) {
    await upsertRate(month, currency, rate, 'cbr');
  }

  // Save crypto rates
  for (const [currency, rate] of Object.entries(cryptoRates)) {
    await upsertRate(month, currency, rate, 'coingecko');
  }
}
