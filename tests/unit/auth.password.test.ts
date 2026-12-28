import { Buffer } from 'node:buffer';
import argon2 from 'argon2';
import { describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import {
  createDummyPasswordHash,
  hashPassword,
  verifyPassword,
} from '../../src/modules/auth/auth.password.js';
import * as blocklist from '../../src/modules/auth/auth.password-blocklist.js';

describe('Protección de contraseñas', () => {
  const password = 'UnaClaveLarga2026!';

  it('genera una huella Argon2id con el perfil aprobado y reconoce la contraseña', async () => {
    const hash = await hashPassword(password);

    expect(hash).not.toBe(password);
    const fields = hash.split('$');
    expect(fields.slice(0, 4)).toEqual(['', 'argon2id', 'v=19', 'm=65536,t=3,p=1']);
    expect(Buffer.from(fields[4], 'base64')).toHaveLength(16);
    expect(Buffer.from(fields[5], 'base64')).toHaveLength(32);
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
    expect(firstHash.split('$')[4]).not.toBe(secondHash.split('$')[4]);
    expect(await verifyPassword(password, firstHash)).toBe(true);
    expect(await verifyPassword(password, secondHash)).toBe(true);
  });

  it('impide guardar más de 128 puntos de código', async () => {
    await expect(hashPassword('á'.repeat(129))).rejects.toBeInstanceOf(ZodError);
  });

  it('rechaza una contraseña vacía al comprobar el acceso', async () => {
    const hash = await hashPassword(password);

    expect(await verifyPassword('', hash)).toBe(false);
  });

  it('genera una huella para exactamente 15 caracteres', async () => {
    const newPassword = 'NuevaClave2026!';

    const hash = await hashPassword(newPassword);

    expect(hash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(newPassword, hash)).toBe(true);
  });

  it('impide generar una huella para 14 caracteres', async () => {
    await expect(hashPassword('a'.repeat(14))).rejects.toBeInstanceOf(ZodError);
  });

  it('impide generar una huella para 14 puntos de código Unicode', async () => {
    const newPassword = '😀'.repeat(14);

    await expect(hashPassword(newPassword)).rejects.toBeInstanceOf(ZodError);
  });

  it('permite generar y verificar 128 puntos de código Unicode', async () => {
    const newPassword = '😀'.repeat(128);

    const hash = await hashPassword(newPassword);

    expect(Buffer.byteLength(newPassword)).toBe(512);
    expect(await verifyPassword(newPassword, hash)).toBe(true);
  });

  it('permite generar y verificar una contraseña de exactamente 72 bytes UTF-8', async () => {
    const newPassword = 'á'.repeat(36);

    expect(Buffer.byteLength(newPassword, 'utf8')).toBe(72);

    const hash = await hashPassword(newPassword);

    expect(await verifyPassword(newPassword, hash)).toBe(true);
  });

  it('acepta 73 bytes UTF-8 sin truncar la contraseña', async () => {
    const newPassword = `${'á'.repeat(36)}a`;

    expect(Buffer.byteLength(newPassword, 'utf8')).toBe(73);

    const hash = await hashPassword(newPassword);
    expect(await verifyPassword(newPassword, hash)).toBe(true);
  });

  it('distingue contraseñas que solo difieren después del byte 72', async () => {
    const validPassword = 'á'.repeat(36);
    const longerPassword = `${validPassword}a`;

    const hash = await hashPassword(validPassword);

    expect(Buffer.byteLength(validPassword, 'utf8')).toBe(72);
    expect(Buffer.byteLength(longerPassword, 'utf8')).toBe(73);

    expect(await verifyPassword(longerPassword, hash)).toBe(false);
  });

  it('conserva los espacios iniciales y finales al generar y verificar el hash', async () => {
    const newPassword = ' Una  frase con espacios ';

    const hash = await hashPassword(newPassword);

    expect(await verifyPassword(newPassword, hash)).toBe(true);
    expect(await verifyPassword(newPassword.trim(), hash)).toBe(false);
  });

  it('verifica como equivalentes las representaciones canónicas de Unicode', async () => {
    const newPassword = 'Cafe\u0301 en la terraza';
    const normalizedPassword = newPassword.normalize('NFC');

    expect(newPassword).not.toBe(normalizedPassword);

    const hash = await hashPassword(newPassword);

    expect(await verifyPassword(newPassword, hash)).toBe(true);
    expect(await verifyPassword(normalizedPassword, hash)).toBe(true);
  });

  it.each([1, 7])('rechaza una contraseña histórica de %i caracteres', async (length) => {
    const short = 'a'.repeat(length);
    const hash = await argon2.hash(short, { parallelism: 1 });
    expect(await verifyPassword(short, hash)).toBe(false);
    await expect(hashPassword(short)).rejects.toBeInstanceOf(ZodError);
  });

  it('distingue mayúsculas al comprobar una contraseña', async () => {
    const hash = await hashPassword(password);
    expect(await verifyPassword(password.toLowerCase(), hash)).toBe(false);
  });

  it('no consulta la lista al verificar una contraseña ya establecida', async () => {
    const candidate = 'StudelyxWallet2026';
    const hash = await argon2.hash(candidate, { parallelism: 1 });
    const lookup = vi.spyOn(blocklist, 'isBlockedPassword');
    expect(await verifyPassword(candidate, hash)).toBe(true);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('rechaza una contraseña excluida antes de generar la huella', async () => {
    const hash = vi.spyOn(argon2, 'hash');
    await expect(hashPassword('StudelyxWallet2026')).rejects.toBeInstanceOf(ZodError);
    expect(hash).not.toHaveBeenCalled();
  });

  it('genera una huella ficticia con el mismo perfil sin consultar la lista', async () => {
    const lookup = vi.spyOn(blocklist, 'isBlockedPassword');
    const hash = await createDummyPasswordHash();
    expect(hash.split('$').slice(1, 4)).toEqual(['argon2id', 'v=19', 'm=65536,t=3,p=1']);
    expect(await verifyPassword(password, hash)).toBe(false);
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([
    ['bcrypt', '$2b$12$' + 'a'.repeat(53)],
    ['otra variante', '$argon2i$v=19$m=65536,t=3,p=1$' + 'A'.repeat(22) + '$' + 'A'.repeat(43)],
    ['huella truncada', '$argon2id$v=19$m=65536,t=3,p=1$AA'],
    ['formato desconocido', 'incompatible'],
    ['base64 inválida', '$argon2id$v=19$m=65536,t=3,p=1$' + '!'.repeat(22) + '$' + 'A'.repeat(43)],
  ])('rechaza %s sin invocar al verificador nativo', async (_, digest) => {
    const verify = vi.spyOn(argon2, 'verify');
    expect(await verifyPassword(password, digest)).toBe(false);
    expect(verify).not.toHaveBeenCalled();
  });

  it('propaga un fallo operativo del verificador', async () => {
    const hash = await hashPassword(password);
    const error = new Error('Fallo operativo simulado');
    vi.spyOn(argon2, 'verify').mockRejectedValueOnce(error);
    await expect(verifyPassword(password, hash)).rejects.toBe(error);
  });
});
