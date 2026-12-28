import 'dotenv/config';
import { URL } from 'node:url';
import { z } from 'zod';

const DEFAULT_FRONTEND_URL = 'http://localhost:5173';

function normalizeFrontendOrigin(value: string): string | undefined {
  // Rechazamos rutas y credenciales antes de que URL normalice el origen.
  if (!/^https?:\/\/[^\s\\/?#@]+\/?$/i.test(value)) {
    return undefined;
  }

  try {
    const url = new URL(value);

    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    ) {
      return undefined;
    }

    return url.origin;
  } catch {
    return undefined;
  }
}

function isValidDatabaseUrl(value: string): boolean {
  if (!value.startsWith('postgresql://') && !value.startsWith('postgres://')) {
    return false;
  }

  if (value !== value.trim() || /[\r\n\t]/.test(value)) {
    return false;
  }

  try {
    const url = new URL(value);

    return (
      Boolean(url.hostname) &&
      url.pathname.startsWith('/') &&
      decodeURIComponent(url.pathname.slice(1)).trim().length > 0
    );
  } catch {
    return false;
  }
}

export const esquemaEntorno = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),

    PORT: z.coerce.number().int().min(1).max(65535).default(3000),

    FRONTEND_URL: z.string().optional(),

    DATABASE_URL: z
      .string()
      .refine(
        isValidDatabaseUrl,
        'DATABASE_URL debe ser una URL PostgreSQL con host y nombre de base de datos.',
      ),
  })
  .transform((data, context) => {
    if (data.NODE_ENV === 'production' && data.FRONTEND_URL === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['FRONTEND_URL'],
        message: 'FRONTEND_URL es obligatoria en producción.',
      });

      return z.NEVER;
    }

    const frontendOrigin = normalizeFrontendOrigin(data.FRONTEND_URL ?? DEFAULT_FRONTEND_URL);

    if (!frontendOrigin) {
      context.addIssue({
        code: 'custom',
        path: ['FRONTEND_URL'],
        message: 'FRONTEND_URL debe ser un origen HTTP o HTTPS válido.',
      });

      return z.NEVER;
    }

    if (data.NODE_ENV === 'production' && !frontendOrigin.startsWith('https://')) {
      context.addIssue({
        code: 'custom',
        path: ['FRONTEND_URL'],
        message: 'FRONTEND_URL debe utilizar HTTPS en producción.',
      });

      return z.NEVER;
    }

    return {
      ...data,
      FRONTEND_URL: frontendOrigin,
    };
  });

const resultado = esquemaEntorno.safeParse(process.env);

if (!resultado.success) {
  // Los valores de las variables pueden contener credenciales.
  const variables = [
    ...new Set(resultado.error.issues.map((problema) => problema.path.join('.') || 'entorno')),
  ];

  console.error('Configuración inválida en las variables ' + variables.join(', ') + '.');

  process.exit(1);
}

export const env = resultado.data;
