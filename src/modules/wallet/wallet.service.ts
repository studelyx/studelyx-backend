import { prisma } from '../../config/database.js';
import { AuthError } from '../auth/auth.errors.js';

export async function getOwnWallet(userId: string) {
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

  return {
    id: wallet.id,
    balances: wallet.balances.map((balance) => ({
      currencyCode: balance.currencyCode,
      amount: balance.amount.toFixed(8),
      decimalPlaces: balance.currency.decimalPlaces,
      active: balance.currency.active,
    })),
    totalUsd: null,
    totalUsdReason: 'RATES_UNAVAILABLE' as const,
  };
}
