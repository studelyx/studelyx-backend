import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError, RequestValidationError } from '../../src/modules/auth/auth.errors.js';
import { createAccessTokenService } from '../../src/modules/auth/auth.jwt.js';

vi.mock('dotenv/config', () => ({}));

const mocks = vi.hoisted(() => ({
  findSession: vi.fn(),
  getRates: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: {
    authSession: {
      findFirst: mocks.findSession,
    },
  },
}));

vi.mock('../../src/modules/exchange-rates/exchange-rates.service.js', () => ({
  getExchangeRates: mocks.getRates,
}));

const path = '/api/exchange-rates';
const secret = 'j'.repeat(32);
const frontend = 'http://localhost:5173';

const tokens = createAccessTokenService({
  secret,
  issuer: 'studelyx-backend',
  audience: 'studelyx-wallet',
});

let app: Express;
let token: string;

function session() {
  return {
    id: 'session-1',
    userId: 'user-1',
    expiresAt: new Date(Date.now() + 60000),
    revokedAt: null,
    user: {
      id: 'user-1',
      isActive: true,
      emailVerifiedAt: new Date('2026-12-20T00:00:00Z'),
    },
  };
}

function data(base = 'USD') {
  return {
    baseCurrencyCode: base,
    provider: 'frankfurter',
    rates: ['ARS', 'COP', 'PEN', 'USD']
      .filter((code) => code !== base)
      .map((quoteCurrencyCode) => ({
        quoteCurrencyCode,
        rate: '1.250000000000',
        referenceDate: '2026-12-29',
        fetchedAt: '2026-12-29T12:00:00.000Z',
        expiresAt: '2026-12-29T13:00:00.000Z',
      })),
  };
}

function get(url = `${path}?base=USD`) {
  return request(app).get(url).set('Authorization', `Bearer ${token}`);
}

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('DATABASE_URL', 'postgresql://test:test@127.0.0.1:1/studelyx_checks');
  vi.stubEnv('FRONTEND_URL', frontend);
  vi.stubEnv('PORT', '3000');

  app = (await import('../../src/app.js')).app;
});

beforeEach(() => {
  vi.stubEnv('JWT_ACCESS_SECRET', secret);
  vi.stubEnv('AUTH_RATE_LIMIT_SECRET', 'f'.repeat(64));

  token = tokens.issue('user-1', 'session-1').accessToken;
  mocks.findSession.mockResolvedValue(session());
  mocks.getRates.mockResolvedValue(data());
});

afterAll(() => vi.unstubAllEnvs());

describe('HTTP de tasas de cambio', () => {
  it.each(['USD', 'COP', 'PEN', 'ARS'])(
    'consulta con base %s y conserva la respuesta del servicio',
    async (base) => {
      mocks.getRates.mockResolvedValue(data(base));

      const response = await get(`${path}?base=${base}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ data: data(base) });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(mocks.getRates).toHaveBeenCalledExactlyOnceWith(base);

      expect(mocks.findSession).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'session-1',
            userId: 'user-1',
          },
        }),
      );
    },
  );

  it.each([
    '',
    '?base=',
    '?base=usd',
    '?base=EUR',
    '?base=USD&extra=1',
    '?base=USD&userId=user-2',
    '?base=USD&base=PEN',
    '?base=USD&base=USD',
    '?base[]=USD',
    '?base[code]=USD',
    '?base=USD&%62ase=COP',
  ])('rechaza parámetros inválidos %s', async (query) => {
    const response = await get(`${path}${query}`);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details).toBeInstanceOf(Array);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(mocks.getRates).not.toHaveBeenCalled();
  });

  it('rechaza solicitudes sin Bearer antes de validar parámetros', async () => {
    const response = await request(app).get(path);

    expect(response.status).toBe(401);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(mocks.findSession).not.toHaveBeenCalled();
    expect(mocks.getRates).not.toHaveBeenCalled();
  });

  it('no acepta la cookie de renovación como autorización', async () => {
    const response = await request(app)
      .get(`${path}?base=USD`)
      .set('Cookie', `studelyx_refresh=${'a'.repeat(64)}`);

    expect(response.status).toBe(401);
    expect(mocks.getRates).not.toHaveBeenCalled();
  });

  it('rechaza un JWT inválido', async () => {
    const response = await request(app)
      .get(`${path}?base=USD`)
      .set('Authorization', 'Bearer invalido');

    expect(response.status).toBe(401);
    expect(mocks.findSession).not.toHaveBeenCalled();
    expect(mocks.getRates).not.toHaveBeenCalled();
  });

  it('rechaza un JWT vencido', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 1000000);
    const expired = tokens.issue('user-1', 'session-1').accessToken;
    clock.mockRestore();

    const response = await request(app)
      .get(`${path}?base=USD`)
      .set('Authorization', `Bearer ${expired}`);

    expect(response.status).toBe(401);
    expect(mocks.getRates).not.toHaveBeenCalled();
  });

  it.each(['ausente', 'revocada', 'vencida'])('rechaza sesión %s', async (state) => {
    const value = session();

    mocks.findSession.mockResolvedValue(
      state === 'ausente'
        ? null
        : {
            ...value,
            revokedAt: state === 'revocada' ? new Date() : null,
            expiresAt: state === 'vencida' ? new Date(Date.now() - 1) : value.expiresAt,
          },
    );

    const response = await get();

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(mocks.getRates).not.toHaveBeenCalled();
  });

  it.each(['ACCOUNT_DISABLED', 'EMAIL_NOT_VERIFIED'])('rechaza %s', async (code) => {
    const value = session();

    mocks.findSession.mockResolvedValue({
      ...value,
      user: {
        ...value.user,
        isActive: code !== 'ACCOUNT_DISABLED',
        emailVerifiedAt: code === 'EMAIL_NOT_VERIFIED' ? null : value.user.emailVerifiedAt,
      },
    });

    const response = await get();

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe(code);
    expect(mocks.getRates).not.toHaveBeenCalled();
  });

  it('conserva el error de base inactiva sin modificar cookies', async () => {
    mocks.getRates.mockRejectedValue(
      new RequestValidationError([{ field: 'base', message: 'Moneda inactiva.' }]),
    );

    const response = await get();

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('controla la indisponibilidad de tasas', async () => {
    mocks.getRates.mockRejectedValue(
      new AuthError(
        503,
        'RATES_UNAVAILABLE',
        'Las tasas de cambio no están disponibles temporalmente.',
      ),
    );

    const response = await get();

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('RATES_UNAVAILABLE');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('rechaza la configuración de autenticación ausente', async () => {
    vi.stubEnv('JWT_ACCESS_SECRET', '');

    const response = await get();

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('AUTH_UNAVAILABLE');
    expect(mocks.getRates).not.toHaveBeenCalled();
  });

  it('no expone detalles internos inesperados', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getRates.mockRejectedValue(new Error('Detalle privado de PostgreSQL'));

    const response = await get();

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(response.text).not.toContain('Detalle privado');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('responde con una lista vacía si el servicio no tiene monedas destino', async () => {
    mocks.getRates.mockResolvedValue({ ...data(), rates: [] });

    const response = await get();

    expect(response.status).toBe(200);
    expect(response.body.data.rates).toEqual([]);
  });

  it('mantiene no-store en errores del analizador JSON', async () => {
    const response = await get().set('Content-Type', 'application/json').send('{');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_JSON');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(mocks.getRates).not.toHaveBeenCalled();
  });

  it.each([
    ['http://localhost:5173', 204],
    ['https://otro.example', 403],
  ] as const)('responde OPTIONS desde %s', async (origin, status) => {
    const response = await request(app)
      .options(path)
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'GET');

    expect(response.status).toBe(status);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['access-control-allow-origin']).toBe(
      status === 204 ? frontend : undefined,
    );
    expect(mocks.getRates).not.toHaveBeenCalled();
  });

  it('conserva el CORS existente para el frontend autorizado', async () => {
    const response = await get().set('Origin', frontend);

    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe(frontend);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('no crea una operación POST en esta ruta', async () => {
    const response = await request(app).post(path).set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(404);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(mocks.getRates).not.toHaveBeenCalled();
  });
});
