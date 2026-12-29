import { prisma } from '../../config/database.js';

export async function listActiveCurrencies() {
  return prisma.currency.findMany({
    where: { active: true },
    orderBy: { code: 'asc' },
    select: {
      code: true,
      name: true,
      symbol: true,
      decimalPlaces: true,
    },
  });
}
