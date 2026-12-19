import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { env } from '../src/config/env.js';

const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 2,
});

const adapter = new PrismaPg(pool);

const prisma = new PrismaClient({
  adapter,
});

const currencies = [
  {
    code: 'USD',
    name: 'Dólar estadounidense',
    symbol: '$',
    decimalPlaces: 2,
  },
  {
    code: 'PEN',
    name: 'Sol peruano',
    symbol: 'S/',
    decimalPlaces: 2,
  },
  {
    code: 'ARS',
    name: 'Peso argentino',
    symbol: '$',
    decimalPlaces: 2,
  },
  {
    code: 'COP',
    name: 'Peso colombiano',
    symbol: '$',
    decimalPlaces: 2,
  },
];

const main = async (): Promise<void> => {
  console.log('Iniciando seed de monedas de Studelyx...');

  for (const currency of currencies) {
    await prisma.currency.upsert({
      where: {
        code: currency.code,
      },
      update: {
        name: currency.name,
        symbol: currency.symbol,
        decimalPlaces: currency.decimalPlaces,
      },
      create: currency,
    });

    console.log(`Moneda ${currency.code} registrada correctamente.`);
  }

  console.log('Seed de monedas finalizado correctamente.');
};

main()
  .catch((error: unknown) => {
    console.error('Error durante el seed de Studelyx:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
