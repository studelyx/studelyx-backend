import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from '../../src/modules/auth/auth.errors.js';
import { createAccessTokenService } from '../../src/modules/auth/auth.jwt.js';

vi.mock('dotenv/config', () => ({}));
const mocks = vi.hoisted(() => ({ session: vi.fn(), currencies: vi.fn(), rates: vi.fn() }));
vi.mock('../../src/config/database.js', () => ({
  prisma: { authSession: { findFirst: mocks.session }, currency: { findMany: mocks.currencies } },
}));
vi.mock('../../src/modules/exchange-rates/exchange-rates.service.js', () => ({
  getExchangeRates: mocks.rates,
}));

const path = '/api/conversions';
const secret = 'c'.repeat(32);
const input = { sourceCurrencyCode: 'USD', targetCurrencyCode: 'COP', amount: '10' };
const tokens = createAccessTokenService({
  secret,
  issuer: 'studelyx-backend',
  audience: 'studelyx-wallet',
});
let app: Express;
let token: string;
function session() {
  return {
    id: 's-1',
    userId: 'u-1',
    expiresAt: new Date(Date.now() + 60000),
    revokedAt: null,
    user: { id: 'u-1', isActive: true, emailVerifiedAt: new Date() },
  };
}
function post(url = path) {
  return request(app).post(url).set('Authorization', `Bearer ${token}`);
}

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('DATABASE_URL', 'postgresql://test:test@127.0.0.1:1/studelyx_checks');
  vi.stubEnv('FRONTEND_URL', 'http://localhost:5173');
  vi.stubEnv('PORT', '3000');
  app = (await import('../../src/app.js')).app;
});
beforeEach(() => {
  vi.stubEnv('JWT_ACCESS_SECRET', secret);
  vi.stubEnv('AUTH_RATE_LIMIT_SECRET', 'f'.repeat(64));
  token = tokens.issue('u-1', 's-1').accessToken;
  mocks.session.mockResolvedValue(session());
  mocks.currencies.mockResolvedValue([{ code: 'USD' }, { code: 'COP' }]);
  mocks.rates.mockResolvedValue({
    baseCurrencyCode: 'USD',
    provider: 'frankfurter',
    rates: [
      {
        quoteCurrencyCode: 'COP',
        rate: '1.250000000000',
        referenceDate: new Date().toISOString().slice(0, 10),
        fetchedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      },
    ],
  });
});
afterAll(() => vi.unstubAllEnvs());

describe('HTTP de conversiones informativas', () => {
  it('calcula usando el servicio real de conversión, JWT y sesión', async () => {
    const response = await post().send(input);
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      sourceCurrencyCode: 'USD',
      targetCurrencyCode: 'COP',
      sourceAmount: '10.00000000',
      convertedAmount: '12.50000000',
      rate: '1.250000000000',
      rounding: { mode: 'HALF_UP', decimalPlaces: 8 },
    });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(mocks.session).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 's-1', userId: 'u-1' } }),
    );
  });
  it.each([
    {},
    { ...input, amount: 10 },
    { ...input, extra: true },
    { ...input, targetCurrencyCode: 'USD' },
  ])('rechaza un cuerpo inválido', async (body) => {
    const response = await post().send(body);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(mocks.rates).not.toHaveBeenCalled();
  });
  it('rechaza parámetros de consulta', async () => {
    expect((await post(`${path}?userId=otro`).send(input)).status).toBe(400);
    expect(mocks.rates).not.toHaveBeenCalled();
  });
  it('exige JSON para un cuerpo presente', async () => {
    const response = await post().set('Content-Type', 'text/plain').send('texto');
    expect(response.status).toBe(415);
    expect(response.headers['cache-control']).toBe('no-store');
  });
  it('rechaza un cuerpo ausente', async () => {
    expect((await post()).status).toBe(400);
  });
  it('rechaza JSON mal formado con no-store', async () => {
    const response = await post().set('Content-Type', 'application/json').send('{');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_JSON');
    expect(response.headers['cache-control']).toBe('no-store');
  });
  it('rechaza un cuerpo mayor que 10 KiB', async () => {
    const response = await post().send({ text: 'a'.repeat(11000) });
    expect(response.status).toBe(413);
    expect(response.headers['cache-control']).toBe('no-store');
  });
  it('rechaza una solicitud sin Bearer antes del cálculo', async () => {
    const response = await request(app).post(path).send(input);
    expect(response.status).toBe(401);
    expect(mocks.rates).not.toHaveBeenCalled();
  });
  it('no acepta una cookie de renovación como autorización', async () => {
    const response = await request(app)
      .post(path)
      .set('Cookie', `studelyx_refresh=${'a'.repeat(64)}`)
      .send(input);
    expect(response.status).toBe(401);
    expect(mocks.rates).not.toHaveBeenCalled();
  });
  it.each(['ausente', 'revocada', 'vencida'])('rechaza sesión %s', async (state) => {
    const value = session();
    mocks.session.mockResolvedValue(
      state === 'ausente'
        ? null
        : {
            ...value,
            revokedAt: state === 'revocada' ? new Date() : null,
            expiresAt: state === 'vencida' ? new Date(0) : value.expiresAt,
          },
    );
    expect((await post().send(input)).status).toBe(401);
    expect(mocks.rates).not.toHaveBeenCalled();
  });
  it.each(['ACCOUNT_DISABLED', 'EMAIL_NOT_VERIFIED'])('rechaza %s', async (code) => {
    const value = session();
    mocks.session.mockResolvedValue({
      ...value,
      user: {
        ...value.user,
        isActive: code !== 'ACCOUNT_DISABLED',
        emailVerifiedAt: code === 'EMAIL_NOT_VERIFIED' ? null : new Date(),
      },
    });
    const response = await post().send(input);
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe(code);
    expect(mocks.rates).not.toHaveBeenCalled();
  });
  it('rechaza una moneda inactiva sin consultar tasas', async () => {
    mocks.currencies.mockResolvedValue([{ code: 'USD' }]);
    expect((await post().send(input)).status).toBe(400);
    expect(mocks.rates).not.toHaveBeenCalled();
  });
  it.each([
    ['999999999999.99999999', '2.000000000000', 'CONVERSION_AMOUNT_OUT_OF_RANGE'],
    ['0.00000001', '0.000000000001', 'CONVERSION_AMOUNT_TOO_SMALL'],
  ])('controla límites del resultado', async (amount, rate, code) => {
    const current = await mocks.rates();
    current.rates[0].rate = rate;
    mocks.rates.mockResolvedValue(current);
    const response = await post().send({ ...input, amount });
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe(code);
  });
  it('conserva el error de tasas sin inventar una equivalencia', async () => {
    mocks.rates.mockRejectedValue(new AuthError(503, 'RATES_UNAVAILABLE', 'Tasas no disponibles.'));
    const response = await post().send(input);
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('RATES_UNAVAILABLE');
    expect(response.body.data).toBeUndefined();
  });
  it('no expone detalles privados de PostgreSQL', async () => {
    mocks.currencies.mockRejectedValue(new Error('Detalle privado'));
    const response = await post().send(input);
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('CONVERSION_UNAVAILABLE');
    expect(response.text).not.toContain('Detalle privado');
  });
  it('responde OPTIONS para el frontend autorizado', async () => {
    const response = await request(app).options(path).set('Origin', 'http://localhost:5173');
    expect(response.status).toBe(204);
    expect(response.headers['cache-control']).toBe('no-store');
  });
  it('no expone un cálculo mediante GET', async () => {
    const response = await request(app).get(path).set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(404);
    expect(mocks.rates).not.toHaveBeenCalled();
  });
});
