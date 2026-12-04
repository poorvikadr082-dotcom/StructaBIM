export interface CurrencyOption {
  code: string;
  name: string;
  symbol: string;
}

const POPULAR_CURRENCY_CODES = [
  'USD',
  'EUR',
  'GBP',
  'INR',
  'AED',
  'SAR',
  'CAD',
  'AUD',
  'SGD',
  'JPY',
  'CNY',
  'CHF',
  'KRW',
  'MYR',
  'ZAR',
  'BRL',
  'MXN',
  'NZD',
  'HKD',
  'SEK',
  'NOK',
  'QAR',
  'KWD',
  'OMR',
  'BHD',
];

const FALLBACK_CURRENCY_CODES = [
  ...POPULAR_CURRENCY_CODES,
  'AFN', 'ALL', 'AMD', 'ANG', 'AOA', 'ARS', 'AWG', 'AZN', 'BAM', 'BBD', 'BDT', 'BGN', 'BIF',
  'BMD', 'BND', 'BOB', 'BSD', 'BTN', 'BWP', 'BYN', 'BZD', 'CDF', 'CLP', 'COP', 'CRC', 'CUP',
  'CVE', 'CZK', 'DJF', 'DKK', 'DOP', 'DZD', 'EGP', 'ERN', 'ETB', 'FJD', 'FKP', 'GEL', 'GHS',
  'GIP', 'GMD', 'GNF', 'GTQ', 'GYD', 'HNL', 'HTG', 'HUF', 'IDR', 'ILS', 'IQD', 'IRR', 'ISK',
  'JMD', 'JOD', 'KES', 'KGS', 'KHR', 'KMF', 'KPW', 'KYD', 'KZT', 'LAK', 'LBP', 'LKR', 'LRD',
  'LSL', 'LYD', 'MAD', 'MDL', 'MGA', 'MKD', 'MMK', 'MNT', 'MOP', 'MRU', 'MUR', 'MVR', 'MWK',
  'MZN', 'NAD', 'NGN', 'NIO', 'NPR', 'PAB', 'PEN', 'PGK', 'PHP', 'PKR', 'PLN', 'PYG', 'RON',
  'RSD', 'RUB', 'RWF', 'SBD', 'SCR', 'SDG', 'SHP', 'SLE', 'SOS', 'SRD', 'SSP', 'STN', 'SYP',
  'SZL', 'THB', 'TJS', 'TMT', 'TND', 'TOP', 'TRY', 'TTD', 'TWD', 'TZS', 'UAH', 'UGX', 'UYU',
  'UZS', 'VES', 'VND', 'VUV', 'WST', 'XAF', 'XCD', 'XOF', 'XPF', 'YER', 'ZMW', 'ZWL',
];

let cachedCurrencies: CurrencyOption[] | null = null;

function resolveSymbol(code: string): string {
  try {
    const parts = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      currencyDisplay: 'narrowSymbol',
    }).formatToParts(0);
    const sym = parts.find((p) => p.type === 'currency')?.value;
    return sym || code;
  } catch {
    try {
      const parts = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: code,
        currencyDisplay: 'symbol',
      }).formatToParts(0);
      return parts.find((p) => p.type === 'currency')?.value || code;
    } catch {
      return code;
    }
  }
}

export function getAllCurrencies(): CurrencyOption[] {
  if (cachedCurrencies) return cachedCurrencies;

  let codes: string[] = FALLBACK_CURRENCY_CODES;
  try {
    const intlWithSupported = Intl as typeof Intl & {
      supportedValuesOf?: (key: 'currency') => string[];
    };
    if (typeof intlWithSupported.supportedValuesOf === 'function') {
      const supported = intlWithSupported.supportedValuesOf('currency');
      if (Array.isArray(supported) && supported.length > 0) {
        codes = supported;
      }
    }
  } catch {
    codes = FALLBACK_CURRENCY_CODES;
  }

  let displayNames: Intl.DisplayNames | null = null;
  try {
    displayNames = new Intl.DisplayNames(['en'], { type: 'currency' });
  } catch {
    displayNames = null;
  }

  const uniqueCodes = Array.from(new Set([...POPULAR_CURRENCY_CODES, ...codes])).filter((c) =>
    /^[A-Z]{3}$/.test(c),
  );

  cachedCurrencies = uniqueCodes.map((code) => ({
    code,
    name: displayNames?.of(code) || code,
    symbol: resolveSymbol(code),
  }));

  return cachedCurrencies;
}

export function getPopularCurrencies(): CurrencyOption[] {
  const allMap = new Map(getAllCurrencies().map((c) => [c.code, c]));
  return POPULAR_CURRENCY_CODES.map((code) => allMap.get(code)).filter(
    (c): c is CurrencyOption => Boolean(c),
  );
}

export function getCurrencySymbol(currencyCode = 'USD'): string {
  const code = (currencyCode || 'USD').toUpperCase();
  const found = getAllCurrencies().find((c) => c.code === code);
  return found?.symbol || resolveSymbol(code);
}

export function formatCurrency(amount: number, currencyCode = 'USD'): string {
  const code = /^[A-Z]{3}$/.test((currencyCode || '').toUpperCase())
    ? currencyCode.toUpperCase()
    : 'USD';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: code,
      currencyDisplay: 'narrowSymbol',
    }).format(amount);
  } catch {
    return `${code} ${amount.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
}

export function formatCurrencyAsciiSafe(amount: number, currencyCode = 'USD'): string {
  const code = /^[A-Z]{3}$/.test((currencyCode || '').toUpperCase())
    ? currencyCode.toUpperCase()
    : 'USD';
  try {
    const resolved = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      currencyDisplay: 'code',
    }).format(amount);
    return resolved;
  } catch {
    return `${code} ${amount.toFixed(2)}`;
  }
}
