import { Buffer } from 'node:buffer';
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

  it('genera una huella bcrypt para una contraseña de exactamente 8 caracteres', async () => {
    const newPassword = 'Abcd123!';

    const hash = await hashPassword(newPassword);

    expect(bcrypt.getRounds(hash)).toBe(12);
    expect(await verifyPassword(newPassword, hash)).toBe(true);
  });

  it('impide generar una huella para una contraseña de 7 caracteres', async () => {
    await expect(hashPassword('a'.repeat(7))).rejects.toBeInstanceOf(ZodError);
  });

  it('impide generar una huella para una contraseña de 7 puntos de código Unicode', async () => {
    const newPassword = '😀'.repeat(7);

    await expect(hashPassword(newPassword)).rejects.toBeInstanceOf(ZodError);
  });

  it('permite generar y verificar una contraseña de 8 puntos de código Unicode', async () => {
    const newPassword = '😀'.repeat(8);

    const hash = await hashPassword(newPassword);

    expect(bcrypt.getRounds(hash)).toBe(12);
    expect(await verifyPassword(newPassword, hash)).toBe(true);
  });

  it('permite generar y verificar una contraseña de exactamente 72 bytes UTF-8', async () => {
    const newPassword = 'á'.repeat(36);

    expect(Buffer.byteLength(newPassword, 'utf8')).toBe(72);

    const hash = await hashPassword(newPassword);

    expect(await verifyPassword(newPassword, hash)).toBe(true);
  });

  it('impide generar una huella para una contraseña de exactamente 73 bytes UTF-8', async () => {
    const newPassword = `${'á'.repeat(36)}a`;

    expect(Buffer.byteLength(newPassword, 'utf8')).toBe(73);

    await expect(hashPassword(newPassword)).rejects.toBeInstanceOf(ZodError);
  });

  it('rechaza durante el login una contraseña que supera los 72 bytes UTF-8', async () => {
    const validPassword = 'á'.repeat(36);
    const oversizedPassword = `${validPassword}a`;

    const hash = await hashPassword(validPassword);

    expect(Buffer.byteLength(validPassword, 'utf8')).toBe(72);
    expect(Buffer.byteLength(oversizedPassword, 'utf8')).toBe(73);

    expect(await verifyPassword(oversizedPassword, hash)).toBe(false);
  });

  it('conserva los espacios iniciales y finales al generar y verificar el hash', async () => {
    const newPassword = ' Abc123 ';

    const hash = await hashPassword(newPassword);

    expect(await verifyPassword(newPassword, hash)).toBe(true);
    expect(await verifyPassword(newPassword.trim(), hash)).toBe(false);
  });

  it('conserva la representación Unicode original al generar y verificar el hash', async () => {
    const newPassword = 'Cafe\u0301Abcd';
    const normalizedPassword = newPassword.normalize('NFC');

    expect(newPassword).not.toBe(normalizedPassword);

    const hash = await hashPassword(newPassword);

    expect(await verifyPassword(newPassword, hash)).toBe(true);
    expect(await verifyPassword(normalizedPassword, hash)).toBe(false);
  });

  it.each([1, 7])('permite verificar una contraseña histórica de %i caracteres', async (length) => {
    const legacyPassword = 'a'.repeat(length);

    // Simulamos una cuenta creada antes de la política actual.
    const legacyHash = await bcrypt.hash(legacyPassword, 12);

    expect(await verifyPassword(legacyPassword, legacyHash)).toBe(true);
    expect(await verifyPassword('incorrecta', legacyHash)).toBe(false);

    await expect(hashPassword(legacyPassword)).rejects.toBeInstanceOf(ZodError);
  });
});
