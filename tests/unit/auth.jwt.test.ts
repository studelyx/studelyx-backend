import jwt from 'jsonwebtoken';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  createAccessTokenService,
} from '../../src/modules/auth/auth.jwt.js';

const configuration = {
  secret: 'secreto-exclusivo-de-pruebas-no-usar-en-produccion',
  issuer: 'studelyx-backend-test',
  audience: 'studelyx-frontend-test',
};

describe('JWT de acceso', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('crea y verifica un JWT con usuario y sesión', () => {
    const service = createAccessTokenService(configuration);

    const result = service.issue('user-1', 'session-1');

    expect(result.expiresIn).toBe(ACCESS_TOKEN_TTL_SECONDS);
    expect(result.tokenType).toBe('Bearer');

    expect(service.verify(result.accessToken)).toEqual({
      userId: 'user-1',
      sessionId: 'session-1',
    });
  });

  it('rechaza un JWT firmado con otro secreto', () => {
    const originalService = createAccessTokenService(configuration);

    const otherService = createAccessTokenService({
      ...configuration,
      secret: 'otro-secreto-exclusivo-para-pruebas-diferentes',
    });

    const result = originalService.issue('user-1', 'session-1');

    expect(() => otherService.verify(result.accessToken)).toThrow(
      'La sesión no es válida o ha vencido.',
    );
  });

  it('rechaza el JWT después de su vencimiento', () => {
    vi.useFakeTimers();

    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'));

    const service = createAccessTokenService(configuration);

    const result = service.issue('user-1', 'session-1');

    vi.setSystemTime(new Date('2026-12-21T12:15:01Z'));

    expect(() => service.verify(result.accessToken)).toThrow(
      'La sesión no es válida o ha vencido.',
    );
  });

  it.each([
    ['issuer', 'otro-emisor'],
    ['audience', 'otra-aplicacion'],
  ] as const)('rechaza un JWT con %s incorrecto', (field, value) => {
    const service = createAccessTokenService(configuration);

    const token = jwt.sign({ sid: 'session-1' }, configuration.secret, {
      algorithm: 'HS256',
      subject: 'user-1',
      issuer: configuration.issuer,
      audience: configuration.audience,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      [field]: value,
    });

    expect(() => service.verify(token)).toThrow('La sesión no es válida o ha vencido.');
  });

  it('rechaza un JWT sin identificador de sesión', () => {
    const service = createAccessTokenService(configuration);

    const token = jwt.sign({}, configuration.secret, {
      algorithm: 'HS256',
      subject: 'user-1',
      issuer: configuration.issuer,
      audience: configuration.audience,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    });

    expect(() => service.verify(token)).toThrow('La sesión no es válida o ha vencido.');
  });

  it('rechaza una configuración con secreto demasiado corto', () => {
    expect(() =>
      createAccessTokenService({
        ...configuration,
        secret: 'corto',
      }),
    ).toThrow();
  });
});
