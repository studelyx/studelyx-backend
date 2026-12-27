import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { loginSchema, passwordSchema } from './auth.schemas.js';

const options = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
  hashLength: 32,
} as const;

// Aceptamos solo el perfil emitido aquí. Así no se ejecutan costes arbitrarios
// ni se pasan huellas malformadas al deserializador. Sal de 16 bytes y resultado de 32.
// Los últimos caracteres de cada campo exigen bits de relleno Base64 nulos.
const encodedHash =
  /^\$argon2id\$v=19\$m=65536,t=3,p=1\$[A-Za-z0-9+/]{21}[AQgw]\$[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]$/;

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(passwordSchema.parse(password), options);
}

export async function createDummyPasswordHash(): Promise<string> {
  return argon2.hash(randomBytes(32), options);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  const validation = loginSchema.shape.password.safeParse(password);

  if (!validation.success || !encodedHash.test(passwordHash)) {
    return false;
  }

  return argon2.verify(passwordHash, validation.data);
}
