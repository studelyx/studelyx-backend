import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';
import { ZodError } from 'zod';
import { Prisma } from '../../src/generated/prisma/client.js';
import { AuthError } from '../../src/modules/auth/auth.errors.js';
import type { AuthRateLimitPolicy } from '../../src/modules/auth/auth.rate-limit.js';

const mocks = vi.hoisted(() => ({
  registerUser: vi.fn(),
  sendEmailVerification: vi.fn(),
  resendEmailVerification: vi.fn(),
  consumeAuthRateLimit: vi.fn(),
}));

vi.mock('../../src/modules/auth/auth.register.js', () => ({
  registerUser: mocks.registerUser,
}));

vi.mock('../../src/modules/auth/auth.email-verification.js', () => ({
  sendEmailVerification: mocks.sendEmailVerification,
  resendEmailVerification: mocks.resendEmailVerification,
  verifyEmail: vi.fn(),
}));

vi.mock('../../src/modules/auth/auth.rate-limit.js', () => ({
  consumeAuthRateLimit: mocks.consumeAuthRateLimit,
}));

describe('Registro y verificación de correo electrónico', () => {
  let app: Express;

  const frontendOrigin = 'http://localhost:5173';

  const validInput = {
    email: 'estudiante@example.com',
    password: 'UnaClaveLarga2026!',
    phoneNumber: '+573001234567',
    countryCode: 'CO',
  };

  const resendResponse = {
    data: {
      message:
        'Si existe una cuenta pendiente de verificación asociada a este correo, podrás recibir un nuevo enlace.',
    },
  };

  function buildRegisteredUser(initialUsdBalance = '250.50') {
    return {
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
            amount: new Prisma.Decimal(initialUsdBalance),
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
    };
  }

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://test:test@127.0.0.1:1/studelyx_test');

    vi.stubEnv('FRONTEND_URL', frontendOrigin);
    vi.stubEnv('NODE_ENV', 'test');

    const application = await import('../../src/app.js');
    app = application.app;
  });

  beforeEach(() => {
    mocks.consumeAuthRateLimit.mockResolvedValue({
      allowed: true,
    });

    mocks.sendEmailVerification.mockResolvedValue(true);
    mocks.resendEmailVerification.mockResolvedValue(undefined);

    mocks.registerUser.mockResolvedValue(buildRegisteredUser());
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  describe('POST /api/auth/register', () => {
    it('rechaza una contraseña excluida antes de crear la cuenta', async () => {
      const password = 'StudelyxWallet2027';
      const response = await request(app)
        .post('/api/auth/register')
        .send({ ...validInput, password });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.details).toContainEqual({
        field: 'password',
        message: 'Elige una contraseña menos previsible.',
      });
      expect(response.text).not.toContain(password);
      expect(mocks.registerUser).not.toHaveBeenCalled();
      expect(mocks.sendEmailVerification).not.toHaveBeenCalled();
    });

    it('entrega la contraseña en NFC al registro sin eliminar espacios', async () => {
      const password = ' Cafe\u0301 de prueba ';
      const response = await request(app)
        .post('/api/auth/register')
        .send({ ...validInput, password });
      expect(response.status).toBe(201);
      expect(mocks.registerUser).toHaveBeenCalledExactlyOnceWith({
        ...validInput,
        password: password.normalize('NFC'),
      });
      expect(response.text).not.toContain(password.normalize('NFC'));
    });

    it('responde 201 con usuario y balances sin entregar una sesión', async () => {
      const response = await request(app).post('/api/auth/register').send(validInput);

      expect(response.status).toBe(201);
      expect(response.body.data.user.id).toBe('user-1');

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('registerIp', [
        expect.any(String),
      ]);

      expect(mocks.sendEmailVerification).toHaveBeenCalledWith('user-1');

      expect(response.body.data.emailVerificationSent).toBe(true);
      expect(response.body.data.requiresEmailVerification).toBe(true);
      expect(response.body.data.wallet.balances).toEqual([
        { currencyCode: 'USD', amount: '250.50' },
        { currencyCode: 'ARS', amount: '0.00' },
        { currencyCode: 'COP', amount: '0.00' },
        { currencyCode: 'PEN', amount: '0.00' },
      ]);

      expect(response.body.data.user).not.toHaveProperty('passwordHash');

      expect(response.body.data).not.toHaveProperty('accessToken');
      expect(response.body.data).not.toHaveProperty('refreshToken');

      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers['cache-control']).toBe('no-store');
    });

    it('responde 201 cuando la billetera tiene los cuatro balances en cero', async () => {
      mocks.registerUser.mockResolvedValueOnce(buildRegisteredUser('0'));

      const response = await request(app).post('/api/auth/register').send(validInput);

      expect(response.status).toBe(201);
      expect(response.body.data.wallet.balances).toEqual([
        { currencyCode: 'USD', amount: '0.00' },
        { currencyCode: 'ARS', amount: '0.00' },
        { currencyCode: 'COP', amount: '0.00' },
        { currencyCode: 'PEN', amount: '0.00' },
      ]);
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
      expect(mocks.sendEmailVerification).not.toHaveBeenCalled();
    });

    it.each([
      ['countryCode', 'ZZ'],
      ['phoneNumber', '+57 300 123 4567'],
    ])('responde 400 cuando el campo %s es inválido', async (field, value) => {
      const response = await request(app)
        .post('/api/auth/register')
        .send({
          ...validInput,
          [field]: value,
        });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.details).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field,
          }),
        ]),
      );

      expect(mocks.registerUser).not.toHaveBeenCalled();
      expect(mocks.sendEmailVerification).not.toHaveBeenCalled();
    });

    it('rechaza intentos del usuario de establecer su saldo inicial', async () => {
      const response = await request(app)
        .post('/api/auth/register')
        .send({
          ...validInput,
          balance: 999999,
          initialUsdBalance: '999999.00',
        });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(mocks.registerUser).not.toHaveBeenCalled();
      expect(mocks.sendEmailVerification).not.toHaveBeenCalled();
    });

    it.each([
      ['EMAIL_TAKEN', 'El correo electrónico ya está registrado.'],
      ['PHONE_TAKEN', 'El teléfono ya está registrado.'],
      ['NICKNAME_TAKEN', 'El nickname ya está registrado.'],
      ['USER_ALREADY_EXISTS', 'Ya existe una cuenta con alguno de los datos proporcionados.'],
    ])('responde 409 cuando el servicio devuelve %s', async (code, message) => {
      mocks.registerUser.mockRejectedValue(new AuthError(409, code, message));

      const response = await request(app).post('/api/auth/register').send(validInput);

      expect(response.status).toBe(409);
      expect(response.body.error).toEqual({
        code,
        message,
      });

      expect(mocks.sendEmailVerification).not.toHaveBeenCalled();
    });

    it('responde 429 cuando se supera el límite de registro por IP', async () => {
      mocks.consumeAuthRateLimit.mockResolvedValueOnce({
        allowed: false,
        retryAfterSeconds: 300,
      });

      const response = await request(app).post('/api/auth/register').send(validInput);

      expect(response.status).toBe(429);
      expect(response.body.error).toEqual({
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Demasiadas solicitudes. Inténtalo nuevamente más tarde.',
      });

      expect(response.headers['retry-after']).toBe('300');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('registerIp', [
        expect.any(String),
      ]);

      expect(mocks.registerUser).not.toHaveBeenCalled();
      expect(mocks.sendEmailVerification).not.toHaveBeenCalled();
    });

    it('responde 503 cuando el servicio de rate limiting no está disponible', async () => {
      mocks.consumeAuthRateLimit.mockRejectedValueOnce(
        new AuthError(
          503,
          'SERVICE_UNAVAILABLE',
          'El servicio de autenticación no está disponible temporalmente.',
        ),
      );

      const response = await request(app).post('/api/auth/register').send(validInput);

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe('SERVICE_UNAVAILABLE');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['retry-after']).toBeUndefined();
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(mocks.registerUser).not.toHaveBeenCalled();
      expect(mocks.sendEmailVerification).not.toHaveBeenCalled();
    });

    it('responde 503 cuando el registro no está disponible', async () => {
      mocks.registerUser.mockRejectedValue(
        new AuthError(
          503,
          'REGISTRATION_UNAVAILABLE',
          'El registro no está disponible temporalmente. Inténtalo más tarde.',
        ),
      );

      const response = await request(app).post('/api/auth/register').send(validInput);

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe('REGISTRATION_UNAVAILABLE');
      expect(mocks.sendEmailVerification).not.toHaveBeenCalled();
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

    it('trata un ZodError inesperado del servicio como error interno y no como error del usuario', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});

      mocks.registerUser.mockRejectedValue(
        new ZodError([
          {
            code: 'custom',
            path: ['privateConfig'],
            message: 'Detalle privado de validación interna',
          },
        ]),
      );

      const response = await request(app).post('/api/auth/register').send(validInput);

      expect(response.status).toBe(500);
      expect(response.body.error).toEqual({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Ocurrió un problema interno. Inténtalo nuevamente.',
      });

      expect(response.body.error).not.toHaveProperty('details');
      expect(response.text).not.toContain('privateConfig');
      expect(response.text).not.toContain('Detalle privado de validación interna');
      expect(mocks.sendEmailVerification).not.toHaveBeenCalled();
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

    it('no confirma el envío cuando el servicio indica que no se envió un correo', async () => {
      mocks.sendEmailVerification.mockResolvedValueOnce(false);

      const response = await request(app).post('/api/auth/register').send(validInput);

      expect(response.status).toBe(201);
      expect(response.body.data.user.id).toBe('user-1');
      expect(response.body.data.requiresEmailVerification).toBe(true);
      expect(response.body.data.emailVerificationSent).toBe(false);

      expect(response.body.data.message).toBe(
        'Cuenta creada. No pudimos enviar el correo de verificación. El envío queda pendiente.',
      );

      expect(response.headers['set-cookie']).toBeUndefined();
    });
  });

  describe('POST /api/auth/resend-verification', () => {
    it.each([
      [' ESTUDIANTE@EXAMPLE.COM ', 'estudiante@example.com'],
      ['inexistente@example.com', 'inexistente@example.com'],
    ])('responde 202 de forma genérica y normaliza el correo', async (input, normalizedEmail) => {
      const response = await request(app)
        .post('/api/auth/resend-verification')
        .set('Origin', frontendOrigin)
        .send({
          email: input,
        });

      expect(response.status).toBe(202);
      expect(response.body).toEqual(resendResponse);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledTimes(2);

      expect(mocks.consumeAuthRateLimit).toHaveBeenNthCalledWith(1, 'resendVerificationIp', [
        expect.any(String),
      ]);

      expect(mocks.consumeAuthRateLimit).toHaveBeenNthCalledWith(2, 'resendVerificationEmail', [
        normalizedEmail,
      ]);

      expect(mocks.resendEmailVerification).toHaveBeenCalledExactlyOnceWith(normalizedEmail);

      expect(mocks.consumeAuthRateLimit.mock.invocationCallOrder[1]).toBeLessThan(
        mocks.resendEmailVerification.mock.invocationCallOrder[0],
      );

      expect(mocks.registerUser).not.toHaveBeenCalled();
      expect(mocks.sendEmailVerification).not.toHaveBeenCalled();
    });

    it.each([
      {},
      {
        email: 'correo-invalido',
      },
      {
        email: validInput.email,
        userId: 'otro-usuario',
      },
    ])('rechaza datos inválidos antes de ejecutar el reenvío', async (input) => {
      const response = await request(app).post('/api/auth/resend-verification').send(input);

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.headers['cache-control']).toBe('no-store');

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('resendVerificationIp', [
        expect.any(String),
      ]);

      expect(mocks.resendEmailVerification).not.toHaveBeenCalled();
    });

    it.each([
      ['resendVerificationIp', 1],
      ['resendVerificationEmail', 2],
    ] as const)('rechaza el reenvío cuando se supera la política %s', async (policy, calls) => {
      mocks.consumeAuthRateLimit.mockImplementation(async (currentPolicy: AuthRateLimitPolicy) => {
        if (currentPolicy === policy) {
          return {
            allowed: false,
            retryAfterSeconds: 240,
          };
        }

        return {
          allowed: true,
        };
      });

      const response = await request(app)
        .post('/api/auth/resend-verification')
        .set('Origin', frontendOrigin)
        .send({
          email: validInput.email,
        });

      expect(response.status).toBe(429);
      expect(response.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
      expect(response.headers['retry-after']).toBe('240');
      expect(response.headers['access-control-expose-headers']).toBe('Retry-After');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledTimes(calls);
      expect(mocks.resendEmailVerification).not.toHaveBeenCalled();
    });

    it.each([
      ['resendVerificationIp', 1],
      ['resendVerificationEmail', 2],
    ] as const)('responde 503 si falla la política %s', async (policy, calls) => {
      mocks.consumeAuthRateLimit.mockImplementation(async (currentPolicy: AuthRateLimitPolicy) => {
        if (currentPolicy === policy) {
          throw new AuthError(
            503,
            'SERVICE_UNAVAILABLE',
            'El servicio de autenticación no está disponible temporalmente.',
          );
        }

        return {
          allowed: true,
        };
      });

      const response = await request(app).post('/api/auth/resend-verification').send({
        email: validInput.email,
      });

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe('SERVICE_UNAVAILABLE');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers['retry-after']).toBeUndefined();

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledTimes(calls);
      expect(mocks.resendEmailVerification).not.toHaveBeenCalled();
    });

    it('maneja un fallo de consulta sin exponer detalles internos', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});

      mocks.resendEmailVerification.mockRejectedValueOnce(
        new Error('Detalle privado de PostgreSQL'),
      );

      const response = await request(app).post('/api/auth/resend-verification').send({
        email: validInput.email,
      });

      expect(response.status).toBe(500);

      expect(response.body.error).toEqual({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Ocurrió un problema interno. Inténtalo nuevamente.',
      });

      expect(response.text).not.toContain('Detalle privado de PostgreSQL');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
    });
  });
});
