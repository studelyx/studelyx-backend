import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { env } from './env.js';

const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

const adapter = new PrismaPg(pool);

export const prisma = new PrismaClient({
  adapter,
});

export const connectDatabase = async (): Promise<void> => {
  await prisma.$connect();

  await prisma.$queryRaw`SELECT 1`;

  console.log('Conexión con PostgreSQL establecida correctamente.');
};

export const disconnectDatabase = async (): Promise<void> => {
  await prisma.$disconnect();

  console.log('Conexión con PostgreSQL cerrada correctamente.');
};
