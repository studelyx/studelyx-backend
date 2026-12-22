import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';
import { Prisma } from '../../src/generated/prisma/client.js';
import { AuthError } from '../../src/modules/auth/auth.errors.js';

const mocks = vi.hoisted(() => ({
  registerUser: vi.fn(),
  sendEmailVerification: vi.fn(),
}));

vi.mock('../../src/modules/auth/auth.register.js', () => ({
  registerUser: mocks.registerUser,
}));

vi.mock('../../src/modules/auth/auth.email-verification.js', () => ({
  sendEmailVerification: mocks.sendEmailVerification,
  verifyEmail: vi.fn(),
}));

describe('POST /api/auth/register', () => {
  let app: Express;

  const validInput = {
    email: 'estudiante@example.com',
    password: 'UnaClaveLarga2026!',
    phoneNumber: '+573001234567',
    countryCode: 'CO',
  };

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://test:test@localhost:5432/studelyx_test');

    vi.stubEnv('FRONTEND_URL', 'http://localhost:5173');
    vi.stubEnv('NODE_ENV', 'test');

    const application = await import('../../src/app.js');
    app = application.app;
  });

  beforeEach(() => {
    mocks.sendEmailVerification.mockResolvedValue(undefined);
    mocks.registerUser.mockResolvedValue({
      id: 'user-1',
      publicId: 'public-1',
      email: validInput.email,
      firstName: null,
      lastName: null,
      nickname: null,
      phoneNumber: validInput.phoneNumber,
      countryCode: validInput.countryCode,
      emailVerifiedAt: null,
      createdAt: new Date('2026-12-21T12:00:00Z'),
      wallet: {
        id: 'wallet-1',
        balances: [
          {
            currencyCode: 'USD',
            amount: new Prisma.Decimal('100'),
          },
          {
            currencyCode: 'ARS',
            amount: new Prisma.Decimal('0'),
          },
          {
            currencyCode: 'COP',
            amount: new Prisma.Decimal('0'),
          },
          {
            currencyCode: 'PEN',
            amount: new Prisma.Decimal('0'),
          },
        ],
      },
    });
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it('responde 201 con usuario y balances sin entregar una sesión', async () => {
    const response = await request(app).post('/api/auth/register').send(validInput);

    expect(response.status).toBe(201);
    expect(response.body.data.user.id).toBe('user-1');
    expect(mocks.sendEmailVerification).toHaveBeenCalledWith('user-1');

    expect(response.body.data.emailVerificationSent).toBe(true);

    expect(response.body.data.requiresEmailVerification).toBe(true);

    expect(response.body.data.wallet.balances).toEqual([
      { currencyCode: 'USD', amount: '100.00' },
      { currencyCode: 'ARS', amount: '0.00' },
      { currencyCode: 'COP', amount: '0.00' },
      { currencyCode: 'PEN', amount: '0.00' },
    ]);

    expect(response.body.data.user).not.toHaveProperty('passwordHash');

    expect(response.body.data).not.toHaveProperty('accessToken');

    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('responde 400 antes de llamar al servicio si faltan datos', async () => {
    const response = await request(app).post('/api/auth/register').send({
      email: validInput.email,
    });

    expect(response.status).toBe(400);

    expect(response.body.error.code).toBe('VALIDATION_ERROR');

    expect(response.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'password',
        }),
      ]),
    );

    expect(mocks.registerUser).not.toHaveBeenCalled();
  });

  it('responde 409 cuando el correo ya está registrado', async () => {
    mocks.registerUser.mockRejectedValue(
      new AuthError(409, 'EMAIL_TAKEN', 'El correo electrónico ya está registrado.'),
    );

    const response = await request(app).post('/api/auth/register').send(validInput);

    expect(response.status).toBe(409);

    expect(response.body.error).toEqual({
      code: 'EMAIL_TAKEN',
      message: 'El correo electrónico ya está registrado.',
    });
  });

  it('responde 503 cuando el registro no está disponible', async () => {
    mocks.registerUser.mockRejectedValue(
      new AuthError(
        503,
        'REGISTRATION_UNAVAILABLE',
        'El registro no está disponible temporalmente.',
      ),
    );

    const response = await request(app).post('/api/auth/register').send(validInput);

    expect(response.status).toBe(503);

    expect(response.body.error.code).toBe('REGISTRATION_UNAVAILABLE');
  });

  it('responde 500 sin publicar detalles del error interno', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.registerUser.mockRejectedValue(new Error('Detalle interno que no debe publicarse'));

    const response = await request(app).post('/api/auth/register').send(validInput);

    expect(response.status).toBe(500);

    expect(response.body.error.code).toBe('INTERNAL_SERVER_ERROR');

    expect(response.text).not.toContain('Detalle interno que no debe publicarse');

    expect(console.error).toHaveBeenCalledWith('Error interno del backend.', { type: 'Error' });
  });

  it('conserva el registro si falla el envío del correo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.sendEmailVerification.mockRejectedValue(
      new Error('Detalle privado del proveedor de correo'),
    );

    const response = await request(app).post('/api/auth/register').send(validInput);

    expect(response.status).toBe(201);
    expect(response.body.data.user.id).toBe('user-1');

    expect(response.body.data.requiresEmailVerification).toBe(true);
    expect(response.body.data.emailVerificationSent).toBe(false);

    expect(response.text).not.toContain('Detalle privado del proveedor de correo');

    expect(response.body.data).not.toHaveProperty('accessToken');
    expect(response.headers['set-cookie']).toBeUndefined();
  });
});
