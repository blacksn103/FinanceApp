export const CURRENCIES = ['USD', 'EUR', 'SGD', 'RUB', 'GBP', 'CNY', 'BTC', 'ETH', 'TON', 'POL', 'TRX'] as const;
export type CurrencyCode = (typeof CURRENCIES)[number];

export const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$',
  EUR: '€',
  SGD: 'S$',
  RUB: '₽',
  GBP: '£',
  CNY: '¥',
  BTC: '₿',
  ETH: 'Ξ',
  TON: 'TON',
  POL: 'POL',
  TRX: 'TRX',
};

export const ACCOUNT_GROUP_TYPES = ['cash', 'banks', 'crypto', 'loans', 'other'] as const;
