import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORTED_CURRENCIES } from '../../src/config/supported-currencies.js';
import { createAccessTokenService } from '../../src/modules/auth/auth.jwt.js';

vi.mock('dotenv/config', () => ({}));

const mocks = vi.hoisted(() => ({
  findCurrencies: vi.fn(),
  findSession: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: {
    currency: { findMany: mocks.findCurrencies },
    authSession: { findFirst: mocks.findSession },
  },
}));

// Secretos sintéticos exclusivos de estas pruebas.
const secret = 'c'.repeat(64);
const frontend = 'http://localhost:5173';

const tokens = createAccessTokenService({
  secret,
  issuer: 'studelyx-backend',
  audience: 'studelyx-wallet',
});

const catalog = [
  {
    code: 'ARS',
    name: 'Peso argentino',
    symbol: '$',
    decimalPlaces: 2,
  },
  {
    code: 'USD',
    name: 'Dólar estadounidense',
    symbol: '$',
    decimalPlaces: 2,
  },
];

let app: Express;
let token: string;

function sessionRow() {
  return {
    id: 'session-a',
    userId: 'user-a',
    expiresAt: new Date(Date.now() + 3600000),
    revokedAt: null as Date | null,
    user: {
      id: 'user-a',
      isActive: true,
      emailVerifiedAt: new Date() as Date | null,
    },
  };
}

describe('GET /api/currencies', () => {
  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('DATABASE_URL', 'postgresql://127.0.0.1:1/studelyx_tests');
    vi.stubEnv('FRONTEND_URL', frontend);
    vi.stubEnv('JWT_ACCESS_SECRET', secret);
    vi.stubEnv('AUTH_RATE_LIMIT_SECRET', 'e'.repeat(64));

    app = (await import('../../src/app.js')).app;
  });

  beforeEach(() => {
    token = tokens.issue('user-a', 'session-a').accessToken;

    mocks.findSession.mockResolvedValue(sessionRow());
    mocks.findCurrencies.mockResolvedValue(catalog);
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it('entrega el catálogo al usuario autenticado sin caché ni cookies nuevas', async () => {
    const response = await request(app).get('/api/currencies').auth(token, { type: 'bearer' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: catalog });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('rechaza solicitudes sin Bearer antes de consultar el catálogo', async () => {
    const response = await request(app).get('/api/currencies');

    expect(response.status).toBe(401);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(mocks.findCurrencies).not.toHaveBeenCalled();
  });

  it.each(['revocada', 'vencida', 'inactiva', 'sin verificar'] as const)(
    'rechaza la sesión o cuenta %s',
    async (state) => {
      const session = sessionRow();

      if (state === 'revocada') session.revokedAt = new Date();
      if (state === 'vencida') session.expiresAt = new Date(0);
      if (state === 'inactiva') session.user.isActive = false;
      if (state === 'sin verificar') session.user.emailVerifiedAt = null;

      mocks.findSession.mockResolvedValue(session);

      const response = await request(app).get('/api/currencies').auth(token, { type: 'bearer' });

      expect(response.status).toBe(state === 'revocada' || state === 'vencida' ? 401 : 403);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(mocks.findCurrencies).not.toHaveBeenCalled();
    },
  );

  it('rechaza una sesión inexistente', async () => {
    mocks.findSession.mockResolvedValue(null);

    const response = await request(app).get('/api/currencies').auth(token, { type: 'bearer' });

    expect(response.status).toBe(401);
    expect(mocks.findCurrencies).not.toHaveBeenCalled();
  });

  it('una cookie sola no permite consultar el catálogo', async () => {
    const response = await request(app)
      .get('/api/currencies')
      .set('Cookie', `studelyx_refresh=${'a'.repeat(64)}`);

    expect(response.status).toBe(401);
    expect(mocks.findCurrencies).not.toHaveBeenCalled();
  });

  it('devuelve 200 y una lista vacía si no hay monedas activas', async () => {
    mocks.findCurrencies.mockResolvedValue([]);

    const response = await request(app).get('/api/currencies').auth(token, { type: 'bearer' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: [] });
  });

  it.each(['active=false', 'code=EUR'])(
    'mantiene los filtros del catálogo ante el parámetro %s',
    async (query) => {
      const response = await request(app)
        .get(`/api/currencies?${query}`)
        .auth(token, { type: 'bearer' });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ data: catalog });
      expect(mocks.findCurrencies).toHaveBeenCalledTimes(1);
      expect(mocks.findCurrencies).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            active: true,
            code: { in: [...SUPPORTED_CURRENCIES] },
          },
        }),
      );
    },
  );

  it('oculta los detalles de un fallo de PostgreSQL', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.findCurrencies.mockRejectedValue(new Error('Detalle privado de PostgreSQL'));

    const response = await request(app).get('/api/currencies').auth(token, { type: 'bearer' });

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(response.text).not.toContain('Detalle privado');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('permite OPTIONS del frontend sin consultar el catálogo', async () => {
    const response = await request(app).options('/api/currencies').set('Origin', frontend);

    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe(frontend);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(mocks.findCurrencies).not.toHaveBeenCalled();
  });

  it('no ofrece una operación POST para modificar monedas', async () => {
    const response = await request(app).post('/api/currencies').send({ code: 'EUR' });

    expect(response.status).toBe(404);
    expect(mocks.findCurrencies).not.toHaveBeenCalled();
  });
});
