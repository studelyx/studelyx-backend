import bcrypt from 'bcrypt';
import { loginSchema, passwordSchema } from './auth.schemas.js';

const PASSWORD_HASH_ROUNDS = 12;

export async function hashPassword(password: string): Promise<string> {
  const validatedPassword = passwordSchema.parse(password);

  return bcrypt.hash(validatedPassword, PASSWORD_HASH_ROUNDS);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  const validation = loginSchema.shape.password.safeParse(password);

  if (!validation.success) {
    return false;
  }

  return bcrypt.compare(validation.data, passwordHash);
}
