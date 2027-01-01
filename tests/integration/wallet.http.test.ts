import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../src/generated/prisma/client.js';
import { createAccessTokenService } from '../../src/modules/auth/auth.jwt.js';

vi.mock('dotenv/config', () => ({}));

const mocks = vi.hoisted(() => ({
  findWallet: vi.fn(),
  rates: vi.fn(),
  findSession: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: {
    wallet: { findUnique: mocks.findWallet },
    authSession: { findFirst: mocks.findSession },
  },
}));

vi.mock('../../src/modules/exchange-rates/exchange-rates.service.js', () => ({
  getExchangeRates: mocks.rates,
}));

// Secretos sintéticos exclusivos de estas pruebas.
const secret = 'w'.repeat(64);
const frontend = 'http://localhost:5173';

const tokens = createAccessTokenService({
  secret,
  issuer: 'studelyx-backend',
  audience: 'studelyx-wallet',
});

let app: Express;
let token: string;

function sessionRow(userId = 'user-a', id = 'session-a') {
  return {
    id,
    userId,
    expiresAt: new Date(Date.now() + 3600000),
    revokedAt: null as Date | null,
    user: {
      id: userId,
      isActive: true,
      emailVerifiedAt: new Date() as Date | null,
    },
  };
}

function walletRow(id = 'wallet-a') {
  return {
    id,
    balances: [
      {
        currencyCode: 'USD',
        amount: new Prisma.Decimal('100'),
        currency: { decimalPlaces: 2, active: true },
      },
    ],
  };
}

describe('GET /api/wallet', () => {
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
    mocks.findWallet.mockResolvedValue(walletRow());
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it('devuelve solo el contrato de billetera y evita cachear la respuesta', async () => {
    const response = await request(app).get('/api/wallet').auth(token, { type: 'bearer' });

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');

    expect(response.body).toEqual({
      data: {
        id: 'wallet-a',
        balances: [
          {
            currencyCode: 'USD',
            amount: '100.00000000',
            decimalPlaces: 2,
            active: true,
          },
        ],
        totalUsd: '100.00000000',
        totalUsdReason: null,
      },
    });

    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('preserva saldos exactos de dos monedas sin calcular un total en USD', async () => {
    mocks.findWallet.mockResolvedValue({
      id: 'wallet-a',
      balances: [
        {
          currencyCode: 'PEN',
          amount: new Prisma.Decimal('0.00000001'),
          currency: { decimalPlaces: 2, active: false },
        },
        {
          currencyCode: 'USD',
          amount: new Prisma.Decimal('999999999999.99999999'),
          currency: { decimalPlaces: 2, active: true },
        },
      ],
    });

    const response = await request(app).get('/api/wallet').auth(token, { type: 'bearer' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: {
        id: 'wallet-a',
        balances: [
          {
            currencyCode: 'PEN',
            amount: '0.00000001',
            decimalPlaces: 2,
            active: false,
          },
          {
            currencyCode: 'USD',
            amount: '999999999999.99999999',
            decimalPlaces: 2,
            active: true,
          },
        ],
        totalUsd: null,
        totalUsdReason: 'INACTIVE_CURRENCY',
      },
    });
  });

  it.each([
    ['USD', '0', '0.00000000', null],
    ['XYZ', '1', null, 'UNSUPPORTED_CURRENCY'],
    ['PEN', '375', null, 'RATES_UNAVAILABLE'],
  ] as const)(
    'preserva el contrato para %s con importe %s',
    async (currencyCode, amount, totalUsd, totalUsdReason) => {
      const wallet = walletRow();
      wallet.balances[0].currencyCode = currencyCode;
      wallet.balances[0].amount = new Prisma.Decimal(amount);
      mocks.findWallet.mockResolvedValue(wallet);
      mocks.rates.mockRejectedValue(new Error('Detalle privado'));

      const response = await request(app).get('/api/wallet').auth(token, { type: 'bearer' });
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        data: {
          id: 'wallet-a',
          balances: [
            { currencyCode, amount: amount + '.00000000', decimalPlaces: 2, active: true },
          ],
          totalUsd,
          totalUsdReason,
        },
      });
      expect(mocks.rates).toHaveBeenCalledTimes(currencyCode === 'PEN' ? 1 : 0);
    },
  );

  it('entrega una billetera sin registros', async () => {
    mocks.findWallet.mockResolvedValue({ id: 'wallet-a', balances: [] });
    const response = await request(app).get('/api/wallet').auth(token, { type: 'bearer' });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: { id: 'wallet-a', balances: [], totalUsd: null, totalUsdReason: 'NO_BALANCES' },
    });
    expect(mocks.rates).not.toHaveBeenCalled();
  });

  it('devuelve el total multimoneda sin aceptar otro propietario', async () => {
    const wallet = walletRow();
    wallet.balances.unshift({
      ...wallet.balances[0],
      currencyCode: 'PEN',
      amount: new Prisma.Decimal('375'),
    });
    mocks.findWallet.mockResolvedValue(wallet);
    mocks.rates.mockResolvedValue({
      baseCurrencyCode: 'USD',
      rates: [
        { quoteCurrencyCode: 'PEN', rate: '3.750000000000', expiresAt: '2099-01-01T00:00:00.000Z' },
      ],
    });
    const response = await request(app)
      .get('/api/wallet?userId=user-b')
      .auth(token, { type: 'bearer' });
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      data: {
        id: 'wallet-a',
        balances: [
          { currencyCode: 'PEN', amount: '375.00000000', decimalPlaces: 2, active: true },
          { currencyCode: 'USD', amount: '100.00000000', decimalPlaces: 2, active: true },
        ],
        totalUsd: '200.00000000',
        totalUsdReason: null,
      },
    });
    expect(mocks.findWallet).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-a' } }),
    );
    expect(mocks.rates).toHaveBeenCalledExactlyOnceWith('USD');
  });

  it('descuenta el tiempo de autenticación del plazo de valoración', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const wallet = walletRow();
      wallet.balances[0].currencyCode = 'PEN';
      mocks.findWallet.mockResolvedValue(wallet);
      mocks.findSession.mockImplementation(async () => {
        vi.advanceTimersByTime(14000);
        return sessionRow();
      });
      let finish!: () => void;
      let started!: () => void;
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      mocks.rates.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
            started();
          }),
      );

      const pending = request(app)
        .get('/api/wallet')
        .auth(token, { type: 'bearer' })
        .then((response) => response);
      await ready;
      await vi.advanceTimersByTimeAsync(1000);
      const response = await pending;
      finish();
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body.data).toMatchObject({
        totalUsd: null,
        totalUsdReason: 'RATES_UNAVAILABLE',
        balances: [{ currencyCode: 'PEN', amount: '100.00000000' }],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('oculta la corrupción de saldos y no inicia la valoración', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const wallet = walletRow();
    wallet.balances[0].amount = new Prisma.Decimal('NaN');
    mocks.findWallet.mockResolvedValue(wallet);
    const response = await request(app).get('/api/wallet').auth(token, { type: 'bearer' });
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.text).not.toMatch(/NaN|Importe|stack/);
    expect(mocks.rates).not.toHaveBeenCalled();
  });

  it.each([undefined, 'Basic abc', 'Bearer token-invalido'])(
    'rechaza la cabecera %s sin consultar billeteras',
    async (authorization) => {
      const pending = request(app).get('/api/wallet');

      if (authorization) {
        pending.set('Authorization', authorization);
      }

      const response = await pending;

      expect(response.status).toBe(401);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(mocks.findWallet).not.toHaveBeenCalled();
      expect(mocks.rates).not.toHaveBeenCalled();
    },
  );

  it('rechaza un JWT vencido', async () => {
    const expired = jwt.sign({ sid: 'session-a' }, secret, {
      algorithm: 'HS256',
      subject: 'user-a',
      issuer: 'studelyx-backend',
      audience: 'studelyx-wallet',
      expiresIn: -1,
    });

    const response = await request(app).get('/api/wallet').auth(expired, { type: 'bearer' });

    expect(response.status).toBe(401);
    expect(mocks.findWallet).not.toHaveBeenCalled();
    expect(mocks.rates).not.toHaveBeenCalled();
  });

  it('una cookie sola no autentica la consulta', async () => {
    const response = await request(app)
      .get('/api/wallet')
      .set('Cookie', `studelyx_refresh=${'a'.repeat(64)}`);

    expect(response.status).toBe(401);
    expect(mocks.findWallet).not.toHaveBeenCalled();
    expect(mocks.rates).not.toHaveBeenCalled();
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

      const response = await request(app).get('/api/wallet').auth(token, { type: 'bearer' });

      expect(response.status).toBe(state === 'revocada' || state === 'vencida' ? 401 : 403);

      expect(mocks.findWallet).not.toHaveBeenCalled();
      expect(mocks.rates).not.toHaveBeenCalled();
    },
  );

  it('rechaza una sesión inexistente', async () => {
    mocks.findSession.mockResolvedValue(null);

    const response = await request(app).get('/api/wallet').auth(token, { type: 'bearer' });

    expect(response.status).toBe(401);
    expect(mocks.findWallet).not.toHaveBeenCalled();
    expect(mocks.rates).not.toHaveBeenCalled();
  });

  it('los parámetros ajenos no cambian al propietario autenticado', async () => {
    const response = await request(app)
      .get('/api/wallet?userId=user-b&walletId=wallet-b')
      .auth(token, { type: 'bearer' });

    expect(response.status).toBe(200);
    expect(response.body.data.id).toBe('wallet-a');

    expect(mocks.findWallet).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-a' },
      }),
    );
  });

  it('otro usuario consulta por su propia identidad', async () => {
    mocks.findSession.mockResolvedValue(sessionRow('user-b', 'session-b'));

    mocks.findWallet.mockResolvedValue(walletRow('wallet-b'));

    const otherToken = tokens.issue('user-b', 'session-b').accessToken;

    const response = await request(app).get('/api/wallet').auth(otherToken, { type: 'bearer' });

    expect(response.status).toBe(200);
    expect(response.body.data.id).toBe('wallet-b');

    expect(mocks.findWallet).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-b' },
      }),
    );
  });

  it('devuelve 404 si la billetera no existe', async () => {
    mocks.findWallet.mockResolvedValue(null);

    const response = await request(app).get('/api/wallet').auth(token, { type: 'bearer' });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('WALLET_NOT_FOUND');
  });

  it('oculta los detalles de un fallo interno', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.findWallet.mockRejectedValue(new Error('Detalle privado de PostgreSQL'));

    const response = await request(app).get('/api/wallet').auth(token, { type: 'bearer' });

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(response.text).not.toContain('Detalle privado');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('no permite elegir una billetera mediante la URL', async () => {
    const response = await request(app).get('/api/wallet/wallet-b').auth(token, { type: 'bearer' });

    expect(response.status).toBe(404);
    expect(mocks.findWallet).not.toHaveBeenCalled();
    expect(mocks.rates).not.toHaveBeenCalled();
  });

  it('permite el preflight del frontend sin consultar datos', async () => {
    const response = await request(app).options('/api/wallet').set('Origin', frontend);

    expect(response.status).toBe(204);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['access-control-allow-origin']).toBe(frontend);
    expect(mocks.findWallet).not.toHaveBeenCalled();
    expect(mocks.rates).not.toHaveBeenCalled();
  });
});
