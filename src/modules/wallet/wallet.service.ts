import { prisma } from '../../config/database.js';
import { AuthError, RequestValidationError } from '../auth/auth.errors.js';
import { getExchangeRates } from '../exchange-rates/exchange-rates.service.js';
import { prepareValuation } from './wallet.valuation.js';

async function valueWallet(plan: ReturnType<typeof prepareValuation>, startedAt: number) {
  if (typeof plan !== 'function') return plan;

  const unavailable = { totalUsd: null, totalUsdReason: 'RATES_UNAVAILABLE' } as const;
  const start = performance.now();
  const deadline = Math.min(start + 6000, startedAt + 15000);
  if (deadline <= start) return unavailable;

  // El plazo pertenece a este consumidor. Otros pueden seguir esperando la misma consulta.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), Math.ceil(deadline - start));
    });
    const rates = await Promise.race([getExchangeRates('USD'), timeout]);
    if (!rates || performance.now() >= deadline) return unavailable;
    return plan(rates, Date.now());
  } catch (error) {
    if (
      performance.now() < deadline &&
      error instanceof RequestValidationError &&
      error.details.some(({ field }) => field === 'base')
    )
      return { totalUsd: null, totalUsdReason: 'INACTIVE_CURRENCY' } as const;
    return unavailable;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function getOwnWallet(userId: string, startedAt = performance.now()) {
  const wallet = await prisma.wallet.findUnique({
    where: { userId },
    select: {
      id: true,
      balances: {
        orderBy: { currencyCode: 'asc' },
        select: {
          currencyCode: true,
          amount: true,
          currency: {
            select: {
              decimalPlaces: true,
              active: true,
            },
          },
        },
      },
    },
  });

  if (!wallet) {
    throw new AuthError(404, 'WALLET_NOT_FOUND', 'No se encontró una billetera para tu cuenta.');
  }

  const balances = wallet.balances.map(({ currencyCode, amount, currency }) => {
    if (
      !amount.isFinite() ||
      amount.lt(0) ||
      amount.gte('1000000000000') ||
      amount.decimalPlaces() > 8
    )
      throw new Error('Importe de balance inválido');

    return {
      currencyCode,
      amount: amount.toFixed(8),
      decimalPlaces: currency.decimalPlaces,
      active: currency.active,
    };
  });

  const valuation = await valueWallet(prepareValuation(balances), startedAt);
  return { id: wallet.id, balances, ...valuation };
}
