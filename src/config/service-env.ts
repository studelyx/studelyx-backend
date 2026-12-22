import 'dotenv/config';
import { Buffer } from 'node:buffer';
import { z } from 'zod';

const jwtAccessSecretSchema = z
  .string()
  .refine(
    (value) => Buffer.byteLength(value, 'utf8') >= 32,
    'JWT_ACCESS_SECRET debe contener al menos 32 bytes UTF-8',
  );

const emailConfigSchema = z.object({
  AWS_REGION: z.string().trim().min(1),
  SES_FROM_EMAIL: z.string().trim().email(),
});

export function readJwtAccessSecret(source: NodeJS.ProcessEnv = process.env): string | undefined {
  const result = jwtAccessSecretSchema.safeParse(source.JWT_ACCESS_SECRET);

  return result.success ? result.data : undefined;
}

export function readEmailConfig(source: NodeJS.ProcessEnv = process.env) {
  const result = emailConfigSchema.safeParse(source);

  return result.success ? result.data : undefined;
}
