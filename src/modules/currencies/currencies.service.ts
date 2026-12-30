import { prisma } from '../../config/database.js';
import { SUPPORTED_CURRENCIES } from '../../config/supported-currencies.js';

export async function listActiveCurrencies() {
  return prisma.currency.findMany({
    where: {
      active: true,
      code: { in: [...SUPPORTED_CURRENCIES] },
    },
    orderBy: { code: 'asc' },
    select: {
      code: true,
      name: true,
      symbol: true,
      decimalPlaces: true,
    },
  });
}
