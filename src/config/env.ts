import 'dotenv/config';
import { z } from 'zod';

const esquemaEntorno = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),

  PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  FRONTEND_URL: z.string().url().default('http://localhost:5173'),

  DATABASE_URL: z
    .string()
    .url('DATABASE_URL debe contener una URL válida')
    .refine(
      (value) => value.startsWith('postgresql://') || value.startsWith('postgres://'),
      'DATABASE_URL debe utilizar una conexión PostgreSQL',
    ),
});

const resultado = esquemaEntorno.safeParse(process.env);

if (!resultado.success) {
  const mensajes = resultado.error.issues
    .map((problema) => `${problema.path.join('.')}: ${problema.message}`)
    .join('; ');

  console.error(`Configuración inválida: ${mensajes}`);
  process.exit(1);
}

export const env = resultado.data;
