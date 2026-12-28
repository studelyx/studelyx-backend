import 'dotenv/config';
import { Buffer } from 'node:buffer';
import { z } from 'zod';

const jwtAccessSecretSchema = z
  .string()
  .refine(
    (value) => value.trim().length > 0,
    'JWT_ACCESS_SECRET no puede contener únicamente espacios.',
  )
  .refine(
    (value) => Buffer.byteLength(value, 'utf8') >= 32,
    'JWT_ACCESS_SECRET debe contener al menos 32 bytes UTF-8',
  );

const authRateLimitSecretSchema = z
  .string()
  .length(64)
  .regex(
    /^[0-9a-f]{64}$/,
    'AUTH_RATE_LIMIT_SECRET debe contener 64 caracteres hexadecimales en minúsculas.',
  );

const emailConfigSchema = z.object({
  AWS_REGION: z.string().trim().min(1),
  SES_FROM_EMAIL: z.string().trim().email(),
});

const initialUsdBalanceSchema = z
  .string()
  .trim()
  .regex(
    /^\d{1,12}(\.\d{1,2})?$/,
    'INITIAL_USD_BALANCE debe ser un importe no negativo con hasta dos decimales.',
  );

export function readJwtAccessSecret(source: NodeJS.ProcessEnv = process.env): string | undefined {
  const result = jwtAccessSecretSchema.safeParse(source.JWT_ACCESS_SECRET);

  if (!result.success) {
    return undefined;
  }

  // Una configuración JWT incorrecta no desactiva el limitador.
  const rateLimitSecret = readAuthRateLimitSecret(source);

  if (rateLimitSecret !== undefined && result.data === rateLimitSecret) {
    return undefined;
  }

  return result.data;
}

export function readAuthRateLimitSecret(
  source: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const result = authRateLimitSecretSchema.safeParse(source.AUTH_RATE_LIMIT_SECRET);

  return result.success ? result.data : undefined;
}

export function readEmailConfig(source: NodeJS.ProcessEnv = process.env) {
  const result = emailConfigSchema.safeParse(source);

  return result.success ? result.data : undefined;
}

export function readInitialUsdBalance(source: NodeJS.ProcessEnv = process.env): string | undefined {
  const result = initialUsdBalanceSchema.safeParse(source.INITIAL_USD_BALANCE);

  if (!result.success) {
    return undefined;
  }

  const [integer, decimals = ''] = result.data.split('.');
  const normalizedInteger = integer.replace(/^0+(?=\d)/, '');

  return `${normalizedInteger}.${decimals.padEnd(2, '0')}`;
}
