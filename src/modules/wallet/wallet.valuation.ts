import { SUPPORTED_CURRENCIES } from '../../config/supported-currencies.js';

type Balance = { currencyCode: string; amount: string; active: boolean };
type Rates = {
  baseCurrencyCode: string;
  rates: readonly { quoteCurrencyCode: string; rate: string; expiresAt: string }[];
};
type Valuation =
  | { totalUsd: string; totalUsdReason: null }
  | {
      totalUsd: null;
      totalUsdReason:
        'NO_BALANCES' | 'UNSUPPORTED_CURRENCY' | 'INACTIVE_CURRENCY' | 'RATES_UNAVAILABLE';
    };

const supported = new Set<string>(SUPPORTED_CURRENCIES);
const usdScale = 100_000_000n;
const rateScale = 1_000_000_000_000n;

function units(value: string, scale: 8 | 12) {
  if (
    typeof value !== 'string' ||
    value.length > 13 + scale ||
    !/^(0|[1-9]\d{0,11})(\.\d+)?$/.test(value)
  )
    return null;
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > scale) return null;
  return BigInt(whole + fraction.padEnd(scale, '0'));
}

function total(value: bigint): Valuation {
  const fraction = (value % usdScale).toString().padStart(8, '0');
  return { totalUsd: `${value / usdScale}.${fraction}`, totalUsdReason: null };
}

// Solo se devuelve una función cuando la valoración necesita cotizaciones.
export function prepareValuation(
  balances: readonly Balance[],
): Valuation | ((rates: Rates, now: number) => Valuation) {
  const seen = new Set<string>();
  const positive = new Map<string, bigint>();
  for (const { currencyCode, amount } of balances) {
    const value = units(amount, 8);
    if (value === null || seen.has(currencyCode)) throw new Error('Balance inválido');
    seen.add(currencyCode);
    if (value > 0n) positive.set(currencyCode, value);
  }

  if (!balances.length) return { totalUsd: null, totalUsdReason: 'NO_BALANCES' };
  if ([...positive.keys()].some((code) => !supported.has(code)))
    return { totalUsd: null, totalUsdReason: 'UNSUPPORTED_CURRENCY' };
  if (
    positive.size &&
    balances.some((b) => !b.active && (positive.has(b.currencyCode) || b.currencyCode === 'USD'))
  )
    return { totalUsd: null, totalUsdReason: 'INACTIVE_CURRENCY' };

  const usd = positive.get('USD') ?? 0n;
  positive.delete('USD');
  if (!positive.size) return total(usd);

  return ({ baseCurrencyCode, rates }, now) => {
    const unavailable = { totalUsd: null, totalUsdReason: 'RATES_UNAVAILABLE' } as const;
    if (baseCurrencyCode !== 'USD' || !Number.isFinite(now)) return unavailable;

    let numerator = usd;
    let denominator = 1n;
    for (const [code, amount] of positive) {
      const matches = rates.filter((row) => row.quoteCurrencyCode === code);
      if (matches.length !== 1) return unavailable;
      const { rate, expiresAt } = matches[0];
      const divisor = units(rate, 12);
      const expires = Date.parse(expiresAt);
      if (!divisor || !(expires > now) || new Date(expires).toISOString() !== expiresAt)
        return unavailable;

      // Suma en unidades de 10^-8 USD sin redondear cada división.
      numerator = numerator * divisor + amount * rateScale * denominator;
      denominator *= divisor;
    }

    // HALF_UP para una fracción no negativa.
    return total((2n * numerator + denominator) / (2n * denominator));
  };
}
