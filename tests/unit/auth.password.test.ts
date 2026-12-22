import bcrypt from 'bcrypt';
import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { hashPassword, verifyPassword } from '../../src/modules/auth/auth.password.js';

describe('Protección de contraseñas', () => {
  const password = 'UnaClaveLarga2026!';

  it('genera una huella bcrypt y reconoce la contraseña correcta', async () => {
    const hash = await hashPassword(password);

    expect(hash).not.toBe(password);
    expect(bcrypt.getRounds(hash)).toBe(12);
    expect(await verifyPassword(password, hash)).toBe(true);
  });

  it('rechaza una contraseña incorrecta', async () => {
    const hash = await hashPassword(password);

    const matches = await verifyPassword('OtraClaveLarga2026!', hash);

    expect(matches).toBe(false);
  });

  it('genera huellas diferentes para la misma contraseña', async () => {
    const firstHash = await hashPassword(password);
    const secondHash = await hashPassword(password);

    expect(firstHash).not.toBe(secondHash);
    expect(await verifyPassword(password, firstHash)).toBe(true);
    expect(await verifyPassword(password, secondHash)).toBe(true);
  });

  it('impide guardar una contraseña que excede el límite de bytes', async () => {
    await expect(hashPassword('á'.repeat(37))).rejects.toBeInstanceOf(ZodError);
  });

  it('rechaza una contraseña vacía al comprobar el acceso', async () => {
    const hash = await hashPassword(password);

    expect(await verifyPassword('', hash)).toBe(false);
  });
});
