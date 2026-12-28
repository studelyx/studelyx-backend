import { describe, expect, it } from 'vitest';
import { createOpaqueToken, hashOpaqueToken } from '../../src/modules/auth/auth.tokens.js';

describe('Tokens aleatorios de autenticación', () => {
  it('genera un token y una huella que permiten comprobarlo después', () => {
    const result = createOpaqueToken();

    expect(result.token).toMatch(/^[a-f0-9]{64}$/);
    expect(result.tokenHash).toMatch(/^[a-f0-9]{64}$/);

    expect(hashOpaqueToken(result.token)).toBe(result.tokenHash);
  });

  it('no identifica un token diferente como el token original', () => {
    const result = createOpaqueToken();

    const differentToken =
      result.token[0] === 'a' ? `b${result.token.slice(1)}` : `a${result.token.slice(1)}`;

    expect(hashOpaqueToken(differentToken)).not.toBe(result.tokenHash);
  });

  it.each(['', 'a'.repeat(63), 'a'.repeat(65), 'z'.repeat(64)])(
    'rechaza un formato de token inválido',
    (token) => {
      expect(hashOpaqueToken(token)).toBeNull();
    },
  );
});
