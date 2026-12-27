import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import type { Express } from 'express';
import { AuthError } from '../../src/modules/auth/auth.errors.js';
import type { AuthRateLimitPolicy } from '../../src/modules/auth/auth.rate-limit.js';

const mocks = vi.hoisted(() => ({
  consumeAuthRateLimit: vi.fn(),
  loginUser: vi.fn(),
  verifyEmail: vi.fn(),
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
  refreshAuthSession: vi.fn(),
  requireAuthSession: vi.fn(),
  revokeAuthSession: vi.fn(),
  revokeAuthSessionByRefreshToken: vi.fn(),
}));

vi.mock('../../src/modules/auth/auth.rate-limit.js', () => ({
  consumeAuthRateLimit: mocks.consumeAuthRateLimit,
}));

vi.mock('../../src/modules/auth/auth.login.js', () => ({
  loginUser: mocks.loginUser,
  getCurrentUser: vi.fn(),
}));

vi.mock('../../src/modules/auth/auth.email-verification.js', () => ({
  sendEmailVerification: vi.fn(),
  resendEmailVerification: vi.fn(),
  verifyEmail: mocks.verifyEmail,
}));

vi.mock('../../src/modules/auth/auth.password-reset.js', () => ({
  requestPasswordReset: mocks.requestPasswordReset,
  resetPassword: mocks.resetPassword,
}));

vi.mock('../../src/modules/auth/auth.session.js', () => ({
  createAuthSession: vi.fn(),
  refreshAuthSession: mocks.refreshAuthSession,
  requireAuthSession: mocks.requireAuthSession,
  revokeAuthSession: mocks.revokeAuthSession,
  revokeAuthSessionByRefreshToken: mocks.revokeAuthSessionByRefreshToken,
}));

describe('Studelyx Backend API', () => {
  let app: Express;

  const frontendOrigin = 'http://localhost:5173';

  const validLoginInput = {
    email: 'estudiante@example.com',
    password: 'UnaClaveLarga2026!',
  };

  const validVerificationToken = 'a'.repeat(64);
  const validRefreshToken = 'a'.repeat(64);
  const rotatedRefreshToken = 'b'.repeat(64);
  const refreshExpiresAt = new Date('2030-01-01T12:00:00Z');
  const jwtSecret = 'a'.repeat(32);

  function signAccessToken(expiresIn = 900, userId = 'user-1', sessionId = 'session-1') {
    return jwt.sign(
      {
        sid: sessionId,
      },
      jwtSecret,
      {
        algorithm: 'HS256',
        subject: userId,
        issuer: 'studelyx-backend',
        audience: 'studelyx-wallet',
        expiresIn,
      },
    );
  }

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://test:test@127.0.0.1:1/studelyx_test');

    vi.stubEnv('FRONTEND_URL', frontendOrigin);
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('INITIAL_USD_BALANCE', '');
    vi.stubEnv('JWT_ACCESS_SECRET', jwtSecret);

    const application = await import('../../src/app.js');

    app = application.app;
  });

  beforeEach(() => {
    vi.stubEnv('JWT_ACCESS_SECRET', jwtSecret);

    mocks.consumeAuthRateLimit.mockResolvedValue({
      allowed: true,
    });

    mocks.verifyEmail.mockResolvedValue(undefined);
    mocks.requestPasswordReset.mockResolvedValue(undefined);
    mocks.resetPassword.mockResolvedValue(undefined);

    mocks.refreshAuthSession.mockResolvedValue({
      accessToken: 'nuevo-access-token',
      expiresIn: 900,
      tokenType: 'Bearer',
      refreshToken: rotatedRefreshToken,
      refreshExpiresAt,
    });

    mocks.requireAuthSession.mockResolvedValue(undefined);
    mocks.revokeAuthSession.mockResolvedValue(undefined);
    mocks.revokeAuthSessionByRefreshToken.mockResolvedValue(undefined);
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  describe('GET /api/health', () => {
    it('debe responder HTTP 200 con el estado del backend', async () => {
      const response = await request(app).get('/api/health');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        status: 'ok',
        service: 'studelyx-backend',
      });
    });
  });

  describe('Rutas inexistentes', () => {
    it('debe responder HTTP 404 cuando la ruta no existe', async () => {
      const response = await request(app).get('/api/ruta-inexistente');

      expect(response.status).toBe(404);
      expect(response.body.error).toEqual({
        code: 'ROUTE_NOT_FOUND',
        message: 'La ruta solicitada no existe.',
      });
    });
  });

  describe('Validación JSON', () => {
    it('debe responder HTTP 400 cuando el JSON es inválido', async () => {
      const response = await request(app)
        .post('/api/test')
        .set('Content-Type', 'application/json')
        .send('{"nombre":');

      expect(response.status).toBe(400);
      expect(response.body.error).toEqual({
        code: 'INVALID_JSON',
        message: 'El formato de los datos enviados no es válido.',
      });
    });

    it('debe responder HTTP 413 cuando la solicitud supera el límite permitido', async () => {
      const response = await request(app)
        .post('/api/auth/register')
        .send({
          firstName: 'a'.repeat(11 * 1024),
        });

      expect(response.status).toBe(413);
      expect(response.body.error).toEqual({
        code: 'PAYLOAD_TOO_LARGE',
        message: 'La solicitud supera el tamaño permitido.',
      });
    });
  });

  describe('Validación de solicitudes de autenticación', () => {
    it('rechaza 14 puntos de código antes de consultar credenciales', async () => {
      const password = '😀'.repeat(14);
      const response = await request(app)
        .post('/api/auth/login')
        .send({ ...validLoginInput, password });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.text).not.toContain(password);
      expect(mocks.loginUser).not.toHaveBeenCalled();
    });

    it('debe responder HTTP 400 cuando los datos del login son inválidos', async () => {
      const response = await request(app).post('/api/auth/login').send({
        email: 'estudiante@example.com',
        password: '',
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

      expect(response.headers['set-cookie']).toBeUndefined();
      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('loginIp', [
        expect.any(String),
      ]);
      expect(mocks.loginUser).not.toHaveBeenCalled();
    });

    it('debe responder HTTP 400 cuando el token de verificación tiene un formato inválido', async () => {
      const response = await request(app).post('/api/auth/verify-email').send({
        token: 'token-invalido',
      });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');

      expect(response.body.error.details).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'token',
          }),
        ]),
      );

      expect(response.headers['cache-control']).toBe('no-store');
      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('verifyEmailIp', [
        expect.any(String),
      ]);
      expect(mocks.verifyEmail).not.toHaveBeenCalled();
    });

    it('debe responder HTTP 503 cuando el saldo inicial no está configurado correctamente', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});

      const response = await request(app).post('/api/auth/register').send({
        email: 'estudiante@example.com',
        password: 'UnaClaveLarga2026!',
        phoneNumber: '+573001234567',
        countryCode: 'CO',
      });

      expect(response.status).toBe(503);
      expect(response.body.error).toEqual({
        code: 'REGISTRATION_UNAVAILABLE',
        message: 'El registro no está disponible temporalmente. Inténtalo más tarde.',
      });

      expect(response.text).not.toContain('INITIAL_USD_BALANCE');
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(console.error).toHaveBeenCalledWith(
        'Configuración ausente o inválida: INITIAL_USD_BALANCE.',
      );
    });
  });

  describe('Rate limiting de autenticación', () => {
    it('aplica las tres políticas de login antes de permitir la autenticación', async () => {
      mocks.loginUser.mockResolvedValue({
        user: {
          id: 'user-1',
          email: validLoginInput.email,
        },
        accessToken: 'test-access-token',
        expiresIn: 900,
        tokenType: 'Bearer',
        refreshToken: 'test-refresh-token',
        refreshExpiresAt: new Date(Date.now() + 60000),
      });

      const response = await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', '192.0.2.100')
        .send({
          ...validLoginInput,
          email: ' ESTUDIANTE@EXAMPLE.COM ',
        });

      expect(response.status).toBe(200);
      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledTimes(3);

      const clientIp = mocks.consumeAuthRateLimit.mock.calls[0]?.[1]?.[0];

      expect(clientIp).toEqual(expect.any(String));
      expect(clientIp).not.toBe('192.0.2.100');

      expect(mocks.consumeAuthRateLimit).toHaveBeenNthCalledWith(1, 'loginIp', [clientIp]);

      expect(mocks.consumeAuthRateLimit).toHaveBeenNthCalledWith(2, 'loginEmailIp', [
        validLoginInput.email,
        clientIp,
      ]);

      expect(mocks.consumeAuthRateLimit).toHaveBeenNthCalledWith(3, 'loginEmail', [
        validLoginInput.email,
      ]);

      expect(mocks.loginUser).toHaveBeenCalledExactlyOnceWith(validLoginInput, expect.any(Object));

      expect(response.body.data.accessToken).toBe('test-access-token');
      expect(response.headers['set-cookie']).toBeDefined();
      expect(response.headers['retry-after']).toBeUndefined();
    });

    it('rechaza el login por IP antes de validar las credenciales', async () => {
      mocks.consumeAuthRateLimit.mockResolvedValueOnce({
        allowed: false,
        retryAfterSeconds: 240,
      });

      const response = await request(app).post('/api/auth/login').send({
        email: validLoginInput.email,
        password: '',
      });

      expect(response.status).toBe(429);
      expect(response.body.error).toEqual({
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Demasiadas solicitudes. Inténtalo nuevamente más tarde.',
      });

      expect(response.headers['retry-after']).toBe('240');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('loginIp', [
        expect.any(String),
      ]);
      expect(mocks.loginUser).not.toHaveBeenCalled();
    });

    it.each([
      ['loginEmailIp', 2],
      ['loginEmail', 3],
    ] as const)('rechaza el login cuando se supera la política %s', async (policy, calls) => {
      mocks.consumeAuthRateLimit.mockImplementation(async (currentPolicy: AuthRateLimitPolicy) => {
        if (currentPolicy === policy) {
          return {
            allowed: false,
            retryAfterSeconds: 180,
          };
        }

        return {
          allowed: true,
        };
      });

      const response = await request(app).post('/api/auth/login').send(validLoginInput);

      expect(response.status).toBe(429);
      expect(response.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
      expect(response.headers['retry-after']).toBe('180');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledTimes(calls);
      expect(mocks.loginUser).not.toHaveBeenCalled();
    });

    it('permite verificar el correo cuando la política por IP lo autoriza', async () => {
      const response = await request(app).post('/api/auth/verify-email').send({
        token: validVerificationToken,
      });

      expect(response.status).toBe(200);
      expect(response.body.data.emailVerified).toBe(true);

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('verifyEmailIp', [
        expect.any(String),
      ]);

      expect(mocks.verifyEmail).toHaveBeenCalledExactlyOnceWith(validVerificationToken);
    });

    it('impide verificar el correo cuando se supera la política por IP', async () => {
      mocks.consumeAuthRateLimit.mockResolvedValueOnce({
        allowed: false,
        retryAfterSeconds: 120,
      });

      const response = await request(app).post('/api/auth/verify-email').send({
        token: validVerificationToken,
      });

      expect(response.status).toBe(429);
      expect(response.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
      expect(response.headers['retry-after']).toBe('120');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(mocks.verifyEmail).not.toHaveBeenCalled();
    });

    it.each([
      ['/api/auth/login', validLoginInput],
      ['/api/auth/verify-email', { token: validVerificationToken }],
    ] as const)('rechaza %s cuando el servicio de rate limiting falla', async (path, body) => {
      mocks.consumeAuthRateLimit.mockRejectedValueOnce(
        new AuthError(
          503,
          'SERVICE_UNAVAILABLE',
          'El servicio de autenticación no está disponible temporalmente.',
        ),
      );

      const response = await request(app).post(path).send(body);

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe('SERVICE_UNAVAILABLE');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['retry-after']).toBeUndefined();
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(mocks.loginUser).not.toHaveBeenCalled();
      expect(mocks.verifyEmail).not.toHaveBeenCalled();
    });

    it('rechaza el login desde un origen no autorizado antes de aplicar políticas por correo', async () => {
      const response = await request(app)
        .post('/api/auth/login')
        .set('Origin', 'https://example.com')
        .send(validLoginInput);

      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('loginIp', [
        expect.any(String),
      ]);

      expect(mocks.loginUser).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/auth/forgot-password', () => {
    const genericResponse = {
      data: {
        message:
          'Si existe una cuenta elegible asociada a este correo, podrás recibir un enlace para restablecer tu contraseña.',
      },
    };

    it.each([
      [' ESTUDIANTE@EXAMPLE.COM ', 'estudiante@example.com'],
      ['inexistente@example.com', 'inexistente@example.com'],
    ])('responde 202 de forma genérica y normaliza el correo', async (input, normalizedEmail) => {
      const response = await request(app)
        .post('/api/auth/forgot-password')
        .set('Origin', frontendOrigin)
        .send({
          email: input,
        });

      expect(response.status).toBe(202);
      expect(response.body).toEqual(genericResponse);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers['retry-after']).toBeUndefined();

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledTimes(2);

      expect(mocks.consumeAuthRateLimit).toHaveBeenNthCalledWith(1, 'forgotPasswordIp', [
        expect.any(String),
      ]);

      expect(mocks.consumeAuthRateLimit).toHaveBeenNthCalledWith(2, 'forgotPasswordEmail', [
        normalizedEmail,
      ]);

      expect(mocks.requestPasswordReset).toHaveBeenCalledExactlyOnceWith(normalizedEmail);

      expect(mocks.consumeAuthRateLimit.mock.invocationCallOrder[1]).toBeLessThan(
        mocks.requestPasswordReset.mock.invocationCallOrder[0],
      );

      expect(mocks.loginUser).not.toHaveBeenCalled();
      expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSessionByRefreshToken).not.toHaveBeenCalled();
    });

    it.each([
      {},
      {
        email: 'correo-invalido',
      },
      {
        email: validLoginInput.email,
        userId: 'otro-usuario',
      },
    ])('rechaza datos inválidos antes de solicitar la recuperación', async (input) => {
      const response = await request(app).post('/api/auth/forgot-password').send(input);

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('forgotPasswordIp', [
        expect.any(String),
      ]);

      expect(mocks.requestPasswordReset).not.toHaveBeenCalled();
    });

    it.each([
      ['forgotPasswordIp', 1],
      ['forgotPasswordEmail', 2],
    ] as const)(
      'rechaza la recuperación cuando se supera la política %s',
      async (policy, calls) => {
        mocks.consumeAuthRateLimit.mockImplementation(
          async (currentPolicy: AuthRateLimitPolicy) => {
            if (currentPolicy === policy) {
              return {
                allowed: false,
                retryAfterSeconds: 240,
              };
            }

            return {
              allowed: true,
            };
          },
        );

        const response = await request(app)
          .post('/api/auth/forgot-password')
          .set('Origin', frontendOrigin)
          .send({
            email: validLoginInput.email,
          });

        expect(response.status).toBe(429);
        expect(response.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
        expect(response.headers['retry-after']).toBe('240');
        expect(response.headers['access-control-expose-headers']).toBe('Retry-After');
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers['set-cookie']).toBeUndefined();

        expect(mocks.consumeAuthRateLimit).toHaveBeenCalledTimes(calls);
        expect(mocks.requestPasswordReset).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['forgotPasswordIp', 1],
      ['forgotPasswordEmail', 2],
    ] as const)('responde 503 cuando no está disponible la política %s', async (policy, calls) => {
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

      const response = await request(app).post('/api/auth/forgot-password').send({
        email: validLoginInput.email,
      });

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe('SERVICE_UNAVAILABLE');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers['retry-after']).toBeUndefined();

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledTimes(calls);
      expect(mocks.requestPasswordReset).not.toHaveBeenCalled();
    });

    it('maneja un fallo inesperado del servicio sin publicar detalles internos', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});

      mocks.requestPasswordReset.mockRejectedValueOnce(
        new Error('Detalle interno simulado de PostgreSQL'),
      );

      const response = await request(app).post('/api/auth/forgot-password').send({
        email: validLoginInput.email,
      });

      expect(response.status).toBe(500);
      expect(response.body.error).toEqual({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Ocurrió un problema interno. Inténtalo nuevamente.',
      });

      expect(response.text).not.toContain('Detalle interno simulado de PostgreSQL');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(mocks.requestPasswordReset).toHaveBeenCalledExactlyOnceWith(validLoginInput.email);
    });
  });

  describe('POST /api/auth/reset-password', () => {
    const path = '/api/auth/reset-password';

    const validInput = {
      token: 'c'.repeat(64),
      newPassword: 'NuevaClave2026!',
    };

    const successResponse = {
      data: {
        passwordReset: true,
        message: 'Tu contraseña fue restablecida correctamente. Inicia sesión nuevamente.',
      },
    };

    const invalidTokenResponse = {
      error: {
        code: 'INVALID_PASSWORD_RESET_TOKEN',
        message: 'El enlace de recuperación no es válido, ya fue utilizado o ha vencido.',
      },
    };

    it('restablece la contraseña sin requerir una sesión ni entregar credenciales', async () => {
      const response = await request(app)
        .post(path)
        .set('X-Forwarded-For', '192.0.2.100')
        .send(validInput);

      expect(response.status).toBe(200);
      expect(response.body).toEqual(successResponse);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers['retry-after']).toBeUndefined();

      expect(response.body.data).not.toHaveProperty('accessToken');
      expect(response.body.data).not.toHaveProperty('refreshToken');
      expect(response.body.data).not.toHaveProperty('user');

      expect(response.text).not.toContain(validInput.token);
      expect(response.text).not.toContain(validInput.newPassword);

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('resetPasswordIp', [
        expect.any(String),
      ]);

      const clientIp = mocks.consumeAuthRateLimit.mock.calls[0]?.[1]?.[0];

      expect(clientIp).not.toBe('192.0.2.100');

      expect(mocks.resetPassword).toHaveBeenCalledExactlyOnceWith(
        validInput.token,
        validInput.newPassword,
      );

      expect(mocks.consumeAuthRateLimit.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.resetPassword.mock.invocationCallOrder[0],
      );

      expect(mocks.requestPasswordReset).not.toHaveBeenCalled();
      expect(mocks.loginUser).not.toHaveBeenCalled();
      expect(mocks.requireAuthSession).not.toHaveBeenCalled();
      expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSessionByRefreshToken).not.toHaveBeenCalled();
    });

    it('permite el restablecimiento sin depender de la configuración JWT', async () => {
      vi.stubEnv('JWT_ACCESS_SECRET', 'incorrecto');

      const response = await request(app).post(path).set('Origin', frontendOrigin).send(validInput);

      expect(response.status).toBe(200);
      expect(response.body).toEqual(successResponse);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(mocks.resetPassword).toHaveBeenCalledExactlyOnceWith(
        validInput.token,
        validInput.newPassword,
      );

      expect(mocks.requireAuthSession).not.toHaveBeenCalled();
      expect(mocks.loginUser).not.toHaveBeenCalled();
    });

    it('ignora las credenciales existentes sin establecer ni eliminar cookies', async () => {
      const response = await request(app)
        .post(path)
        .set('Origin', frontendOrigin)
        .set('Authorization', `Bearer ${signAccessToken(-1)}`)
        .set('Cookie', `studelyx_refresh=${validRefreshToken}`)
        .send(validInput);

      expect(response.status).toBe(200);
      expect(response.body).toEqual(successResponse);

      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers['cache-control']).toBe('no-store');

      expect(mocks.resetPassword).toHaveBeenCalledExactlyOnceWith(
        validInput.token,
        validInput.newPassword,
      );

      expect(mocks.requireAuthSession).not.toHaveBeenCalled();
      expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSessionByRefreshToken).not.toHaveBeenCalled();
    });

    it.each([
      ['15 caracteres', 'NuevaClave2026!'],
      ['128 puntos de código Unicode', '😀'.repeat(128)],
      ['72 bytes UTF-8', 'á'.repeat(36)],
      ['espacios iniciales y finales', ' frase de prueba '],
      ['Unicode sin normalizar', 'Cafe\u0301 en la terraza'],
    ] as const)(
      'entrega al servicio la contraseña en NFC con %s',
      async (_scenario, newPassword) => {
        const response = await request(app).post(path).send({
          token: validInput.token,
          newPassword,
        });

        expect(response.status).toBe(200);
        expect(response.body).toEqual(successResponse);

        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers['set-cookie']).toBeUndefined();

        expect(mocks.resetPassword).toHaveBeenCalledExactlyOnceWith(
          validInput.token,
          newPassword.normalize('NFC'),
        );

        expect(response.text).not.toContain(newPassword);
      },
    );

    it.each([
      ['cuerpo vacío', {}],
      ['token ausente', { newPassword: validInput.newPassword }],
      ['token nulo', { ...validInput, token: null }],
      ['token numérico', { ...validInput, token: 123 }],
      ['token como objeto', { ...validInput, token: {} }],
      ['contraseña ausente', { token: validInput.token }],
      ['contraseña nula', { ...validInput, newPassword: null }],
      ['contraseña numérica', { ...validInput, newPassword: 123 }],
      ['contraseña vacía', { ...validInput, newPassword: '' }],
      ['contraseña corta', { ...validInput, newPassword: 'a'.repeat(14) }],
      ['contraseña Unicode corta', { ...validInput, newPassword: '😀'.repeat(14) }],
      ['contraseña de 129 puntos', { ...validInput, newPassword: '😀'.repeat(129) }],
      ['identificador adicional', { ...validInput, userId: 'otro-usuario' }],
      ['correo adicional', { ...validInput, email: validLoginInput.email }],
    ] as const)('responde VALIDATION_ERROR ante %s', async (_scenario, input) => {
      const response = await request(app).post(path).send(input);

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.message).toBe('Revisa los datos enviados.');
      expect(response.body.error.details).toEqual(expect.any(Array));

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers['retry-after']).toBeUndefined();

      expect(response.text).not.toContain(validInput.token);
      expect(response.text).not.toContain(validInput.newPassword);

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('resetPasswordIp', [
        expect.any(String),
      ]);

      expect(mocks.resetPassword).not.toHaveBeenCalled();
      expect(mocks.requestPasswordReset).not.toHaveBeenCalled();
      expect(mocks.loginUser).not.toHaveBeenCalled();
    });

    it('identifica newPassword como el campo inválido sin exponer su valor', async () => {
      const invalidPassword = 'Abc123!';

      const response = await request(app).post(path).send({
        token: validInput.token,
        newPassword: invalidPassword,
      });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');

      expect(response.body.error.details).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'newPassword',
          }),
        ]),
      );

      expect(response.text).not.toContain(invalidPassword);
      expect(response.text).not.toContain(validInput.token);
      expect(mocks.resetPassword).not.toHaveBeenCalled();
    });

    it.each([
      ['vacío', ''],
      ['demasiado corto', 'a'.repeat(63)],
      ['demasiado largo', 'a'.repeat(65)],
      ['no hexadecimal', 'g'.repeat(64)],
      ['en mayúsculas', 'A'.repeat(64)],
      ['con espacios', ` ${validInput.token} `],
    ] as const)(
      'delega el token textual %s y conserva el error uniforme del servicio',
      async (_scenario, token) => {
        mocks.resetPassword.mockRejectedValueOnce(
          new AuthError(400, invalidTokenResponse.error.code, invalidTokenResponse.error.message),
        );

        const response = await request(app).post(path).send({
          token,
          newPassword: validInput.newPassword,
        });

        expect(response.status).toBe(400);
        expect(response.body).toEqual(invalidTokenResponse);

        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers['set-cookie']).toBeUndefined();
        expect(response.headers['retry-after']).toBeUndefined();

        expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('resetPasswordIp', [
          expect.any(String),
        ]);

        expect(mocks.resetPassword).toHaveBeenCalledExactlyOnceWith(token, validInput.newPassword);

        expect(response.text).not.toContain(validInput.newPassword);

        if (token.length > 0) {
          expect(response.text).not.toContain(token);
        }
      },
    );

    it('conserva el error de un enlace válido en formato pero inutilizable', async () => {
      mocks.resetPassword.mockRejectedValueOnce(
        new AuthError(400, invalidTokenResponse.error.code, invalidTokenResponse.error.message),
      );

      const response = await request(app)
        .post(path)
        .set('Cookie', `studelyx_refresh=${validRefreshToken}`)
        .send(validInput);

      expect(response.status).toBe(400);
      expect(response.body).toEqual(invalidTokenResponse);
      expect(response.body.error).not.toHaveProperty('details');

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(response.text).not.toContain(validInput.token);
      expect(response.text).not.toContain(validInput.newPassword);

      expect(mocks.resetPassword).toHaveBeenCalledExactlyOnceWith(
        validInput.token,
        validInput.newPassword,
      );

      expect(mocks.loginUser).not.toHaveBeenCalled();
      expect(mocks.requireAuthSession).not.toHaveBeenCalled();
    });

    it.each([
      ['válido', validInput],
      ['inválido', {}],
    ] as const)(
      'aplica el límite por IP antes de validar un cuerpo %s',
      async (_scenario, input) => {
        mocks.consumeAuthRateLimit.mockResolvedValueOnce({
          allowed: false,
          retryAfterSeconds: 240,
        });

        const response = await request(app)
          .post(path)
          .set('Origin', frontendOrigin)
          .set('Cookie', `studelyx_refresh=${validRefreshToken}`)
          .send(input);

        expect(response.status).toBe(429);
        expect(response.body.error).toEqual({
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Demasiadas solicitudes. Inténtalo nuevamente más tarde.',
        });

        expect(response.headers['retry-after']).toBe('240');
        expect(response.headers['access-control-expose-headers']).toBe('Retry-After');
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers['set-cookie']).toBeUndefined();

        expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('resetPasswordIp', [
          expect.any(String),
        ]);

        expect(mocks.resetPassword).not.toHaveBeenCalled();
        expect(mocks.requestPasswordReset).not.toHaveBeenCalled();
        expect(mocks.loginUser).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['válido', validInput],
      ['inválido', {}],
    ] as const)(
      'responde 503 antes de validar un cuerpo %s si falla el limitador',
      async (_scenario, input) => {
        mocks.consumeAuthRateLimit.mockRejectedValueOnce(
          new AuthError(
            503,
            'SERVICE_UNAVAILABLE',
            'El servicio de autenticación no está disponible temporalmente.',
          ),
        );

        const response = await request(app)
          .post(path)
          .set('Cookie', `studelyx_refresh=${validRefreshToken}`)
          .send(input);

        expect(response.status).toBe(503);
        expect(response.body.error).toEqual({
          code: 'SERVICE_UNAVAILABLE',
          message: 'El servicio de autenticación no está disponible temporalmente.',
        });

        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers['retry-after']).toBeUndefined();
        expect(response.headers['set-cookie']).toBeUndefined();

        expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('resetPasswordIp', [
          expect.any(String),
        ]);

        expect(mocks.resetPassword).not.toHaveBeenCalled();
        expect(mocks.loginUser).not.toHaveBeenCalled();
      },
    );

    it('maneja un fallo interno sin exponer contraseñas, tokens ni detalles internos', async () => {
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});

      const internalDetail = 'Detalle interno simulado de PostgreSQL';

      mocks.resetPassword.mockRejectedValueOnce(
        new Error(`${internalDetail} ${validInput.token} ${validInput.newPassword}`),
      );

      const response = await request(app)
        .post(path)
        .set('Cookie', `studelyx_refresh=${validRefreshToken}`)
        .send(validInput);

      expect(response.status).toBe(500);
      expect(response.body.error).toEqual({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Ocurrió un problema interno. Inténtalo nuevamente.',
      });

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers['retry-after']).toBeUndefined();

      expect(response.text).not.toContain(internalDetail);
      expect(response.text).not.toContain(validInput.token);
      expect(response.text).not.toContain(validInput.newPassword);

      const logs = JSON.stringify(errorLog.mock.calls);

      expect(logs).not.toContain(internalDetail);
      expect(logs).not.toContain(validInput.token);
      expect(logs).not.toContain(validInput.newPassword);

      expect(mocks.resetPassword).toHaveBeenCalledExactlyOnceWith(
        validInput.token,
        validInput.newPassword,
      );

      expect(mocks.loginUser).not.toHaveBeenCalled();
      expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
      expect(mocks.requireAuthSession).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/auth/refresh', () => {
    it('renueva la sesión y establece una nueva cookie sin exponer el refresh token en el JSON', async () => {
      const response = await request(app)
        .post('/api/auth/refresh')
        .set('Origin', frontendOrigin)
        .set('Cookie', `other_cookie=example; studelyx_refresh=${validRefreshToken}`);

      expect(response.status).toBe(200);

      expect(response.body).toEqual({
        data: {
          accessToken: 'nuevo-access-token',
          expiresIn: 900,
          tokenType: 'Bearer',
        },
      });

      expect(response.text).not.toContain(validRefreshToken);
      expect(response.text).not.toContain(rotatedRefreshToken);
      expect(response.headers['cache-control']).toBe('no-store');

      const cookie = response.headers['set-cookie']?.[0];

      expect(cookie).toContain(`studelyx_refresh=${rotatedRefreshToken}`);
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Lax');
      expect(cookie).toContain('Path=/api/auth');
      expect(cookie).toContain(`Expires=${refreshExpiresAt.toUTCString()}`);

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('refreshIp', [
        expect.any(String),
      ]);

      expect(mocks.refreshAuthSession).toHaveBeenCalledExactlyOnceWith(
        validRefreshToken,
        expect.any(Object),
      );

      expect(mocks.consumeAuthRateLimit.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.refreshAuthSession.mock.invocationCallOrder[0],
      );
    });

    it.each([undefined, 'https://example.com', 'null'])(
      'rechaza la renovación con un origen ausente o no autorizado',
      async (origin) => {
        const pendingRequest = request(app)
          .post('/api/auth/refresh')
          .set('Cookie', `studelyx_refresh=${validRefreshToken}`);

        if (origin !== undefined) {
          pendingRequest.set('Origin', origin);
        }

        const response = await pendingRequest;

        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers['set-cookie']).toBeUndefined();

        expect(mocks.consumeAuthRateLimit).not.toHaveBeenCalled();
        expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
      },
    );

    it.each([
      undefined,
      'other_cookie=example',
      'studelyx_refresh=',
      'studelyx_refresh=token-invalido',
      `studelyx_refresh=${validRefreshToken}; studelyx_refresh=${rotatedRefreshToken}`,
      `studelyx_refresh; studelyx_refresh=${validRefreshToken}`,
    ])('rechaza una cookie ausente, inválida o duplicada', async (cookie) => {
      const pendingRequest = request(app).post('/api/auth/refresh').set('Origin', frontendOrigin);

      if (cookie !== undefined) {
        pendingRequest.set('Cookie', cookie);
      }

      const response = await pendingRequest;

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHORIZED');
      expect(response.headers['cache-control']).toBe('no-store');

      const clearedCookie = response.headers['set-cookie']?.[0];

      expect(clearedCookie).toContain('studelyx_refresh=;');
      expect(clearedCookie).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
      expect(clearedCookie).toContain('Path=/api/auth');

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('refreshIp', [
        expect.any(String),
      ]);

      expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
    });

    it('no acepta un refresh token enviado únicamente en el cuerpo JSON', async () => {
      const response = await request(app)
        .post('/api/auth/refresh')
        .set('Origin', frontendOrigin)
        .send({
          refreshToken: validRefreshToken,
        });

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHORIZED');
      expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
    });

    it('rechaza la renovación cuando se supera el rate limit sin eliminar la cookie', async () => {
      mocks.consumeAuthRateLimit.mockResolvedValueOnce({
        allowed: false,
        retryAfterSeconds: 180,
      });

      const response = await request(app)
        .post('/api/auth/refresh')
        .set('Origin', frontendOrigin)
        .set('Cookie', `studelyx_refresh=${validRefreshToken}`);

      expect(response.status).toBe(429);
      expect(response.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
      expect(response.headers['retry-after']).toBe('180');
      expect(response.headers['access-control-expose-headers']).toBe('Retry-After');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
    });

    it('rechaza la renovación si el rate limiter falla y conserva la cookie', async () => {
      mocks.consumeAuthRateLimit.mockRejectedValueOnce(
        new AuthError(
          503,
          'SERVICE_UNAVAILABLE',
          'El servicio de autenticación no está disponible temporalmente.',
        ),
      );

      const response = await request(app)
        .post('/api/auth/refresh')
        .set('Origin', frontendOrigin)
        .set('Cookie', `studelyx_refresh=${validRefreshToken}`);

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe('SERVICE_UNAVAILABLE');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers['retry-after']).toBeUndefined();

      expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
    });

    it.each([
      [401, 'UNAUTHORIZED'],
      [403, 'ACCOUNT_DISABLED'],
      [403, 'EMAIL_NOT_VERIFIED'],
    ] as const)('elimina la cookie ante el error definitivo %s %s', async (status, code) => {
      mocks.refreshAuthSession.mockRejectedValueOnce(
        new AuthError(status, code, 'Error de autenticación controlado.'),
      );

      const response = await request(app)
        .post('/api/auth/refresh')
        .set('Origin', frontendOrigin)
        .set('Cookie', `studelyx_refresh=${validRefreshToken}`);

      expect(response.status).toBe(status);
      expect(response.body.error.code).toBe(code);
      expect(response.headers['cache-control']).toBe('no-store');

      const clearedCookie = response.headers['set-cookie']?.[0];

      expect(clearedCookie).toContain('studelyx_refresh=;');
      expect(clearedCookie).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
      expect(clearedCookie).toContain('Path=/api/auth');

      expect(mocks.refreshAuthSession).toHaveBeenCalledTimes(1);
    });

    it('rechaza temporalmente la renovación si el secreto JWT no está configurado', async () => {
      vi.stubEnv('JWT_ACCESS_SECRET', 'incorrecto');

      const response = await request(app)
        .post('/api/auth/refresh')
        .set('Origin', frontendOrigin)
        .set('Cookie', `studelyx_refresh=${validRefreshToken}`);

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe('AUTH_UNAVAILABLE');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.text).not.toContain('JWT_ACCESS_SECRET');

      expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
    });

    it('maneja un fallo interno sin exponer detalles ni eliminar la cookie', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});

      mocks.refreshAuthSession.mockRejectedValueOnce(new Error('Detalle interno simulado'));

      const response = await request(app)
        .post('/api/auth/refresh')
        .set('Origin', frontendOrigin)
        .set('Cookie', `studelyx_refresh=${validRefreshToken}`);

      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe('INTERNAL_SERVER_ERROR');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.text).not.toContain('Detalle interno simulado');
    });
  });

  describe('POST /api/auth/logout', () => {
    it.each([
      'sin access token',
      'con access token vencido',
      'con access token de otra sesión',
    ] as const)('permite cerrar la sesión mediante cookie %s', async (scenario) => {
      const pendingRequest = request(app)
        .post('/api/auth/logout')
        .set('Origin', frontendOrigin)
        .set('Cookie', `studelyx_refresh=${validRefreshToken}`);

      if (scenario === 'con access token vencido') {
        pendingRequest.set('Authorization', `Bearer ${signAccessToken(-1)}`);
      }

      if (scenario === 'con access token de otra sesión') {
        pendingRequest.set(
          'Authorization',
          `Bearer ${signAccessToken(900, 'user-2', 'session-2')}`,
        );
      }

      const response = await pendingRequest;

      expect(response.status).toBe(204);
      expect(response.text).toBe('');
      expect(response.headers['cache-control']).toBe('no-store');

      const clearedCookie = response.headers['set-cookie']?.[0];

      expect(clearedCookie).toContain('studelyx_refresh=;');
      expect(clearedCookie).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
      expect(clearedCookie).toContain('Path=/api/auth');
      expect(clearedCookie).toContain('HttpOnly');
      expect(clearedCookie).toContain('SameSite=Lax');

      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('logoutIp', [
        expect.any(String),
      ]);

      expect(mocks.revokeAuthSessionByRefreshToken).toHaveBeenCalledExactlyOnceWith(
        validRefreshToken,
      );

      expect(mocks.consumeAuthRateLimit.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.revokeAuthSessionByRefreshToken.mock.invocationCallOrder[0],
      );

      expect(mocks.requireAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSession).not.toHaveBeenCalled();
      expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
    });

    it('permite cerrar la sesión mediante cookie sin depender del secreto JWT', async () => {
      vi.stubEnv('JWT_ACCESS_SECRET', 'incorrecto');

      const response = await request(app)
        .post('/api/auth/logout')
        .set('Origin', frontendOrigin)
        .set('Cookie', `studelyx_refresh=${validRefreshToken}`);

      expect(response.status).toBe(204);

      expect(mocks.revokeAuthSessionByRefreshToken).toHaveBeenCalledExactlyOnceWith(
        validRefreshToken,
      );

      expect(mocks.requireAuthSession).not.toHaveBeenCalled();
    });

    it.each([undefined, 'https://example.com', 'null'])(
      'rechaza el cierre mediante cookie cuando el origen no está autorizado',
      async (origin) => {
        const pendingRequest = request(app)
          .post('/api/auth/logout')
          .set('Cookie', `studelyx_refresh=${validRefreshToken}`);

        if (origin !== undefined) {
          pendingRequest.set('Origin', origin);
        }

        const response = await pendingRequest;

        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers['set-cookie']).toBeUndefined();

        expect(mocks.consumeAuthRateLimit).not.toHaveBeenCalled();
        expect(mocks.revokeAuthSessionByRefreshToken).not.toHaveBeenCalled();
        expect(mocks.revokeAuthSession).not.toHaveBeenCalled();
      },
    );

    it.each([
      'studelyx_refresh=',
      'studelyx_refresh=token-invalido',
      `studelyx_refresh=${validRefreshToken}; studelyx_refresh=${rotatedRefreshToken}`,
      `studelyx_refresh; studelyx_refresh=${validRefreshToken}`,
    ])('rechaza cookies inválidas sin recurrir al Bearer alternativo', async (cookie) => {
      const response = await request(app)
        .post('/api/auth/logout')
        .set('Origin', frontendOrigin)
        .set('Cookie', cookie)
        .set('Authorization', `Bearer ${signAccessToken()}`);

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHORIZED');
      expect(response.headers['cache-control']).toBe('no-store');

      const clearedCookie = response.headers['set-cookie']?.[0];

      expect(clearedCookie).toContain('studelyx_refresh=;');
      expect(clearedCookie).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');

      expect(mocks.consumeAuthRateLimit).not.toHaveBeenCalled();
      expect(mocks.requireAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSessionByRefreshToken).not.toHaveBeenCalled();
    });

    it('permite repetir el cierre de una sesión mediante la misma cookie', async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await request(app)
          .post('/api/auth/logout')
          .set('Origin', frontendOrigin)
          .set('Cookie', `studelyx_refresh=${validRefreshToken}`);

        expect(response.status).toBe(204);
        expect(response.text).toBe('');
        expect(response.headers['set-cookie']).toBeDefined();
      }

      expect(mocks.revokeAuthSessionByRefreshToken).toHaveBeenCalledTimes(2);
      expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
    });

    it('conserva el cierre mediante Bearer válido cuando no hay cookie de sesión', async () => {
      const response = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', 'other_cookie=example')
        .set('Authorization', `Bearer ${signAccessToken()}`);

      expect(response.status).toBe(204);
      expect(response.text).toBe('');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeDefined();

      expect(mocks.requireAuthSession).toHaveBeenCalledExactlyOnceWith('user-1', 'session-1');

      expect(mocks.revokeAuthSession).toHaveBeenCalledExactlyOnceWith('user-1', 'session-1');

      expect(mocks.revokeAuthSessionByRefreshToken).not.toHaveBeenCalled();
      expect(mocks.consumeAuthRateLimit).not.toHaveBeenCalled();
    });

    it('rechaza un access token vencido cuando no existe cookie de sesión', async () => {
      const response = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${signAccessToken(-1)}`);

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHORIZED');
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(mocks.requireAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSessionByRefreshToken).not.toHaveBeenCalled();
    });

    it('no permite cerrar una sesión proporcionando credenciales únicamente en el cuerpo JSON', async () => {
      const response = await request(app)
        .post('/api/auth/logout')
        .set('Origin', frontendOrigin)
        .send({
          refreshToken: validRefreshToken,
          userId: 'user-1',
          sessionId: 'session-1',
        });

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHORIZED');
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(mocks.revokeAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSessionByRefreshToken).not.toHaveBeenCalled();
    });

    it('rechaza un origen no autorizado incluso cuando se presenta un Bearer válido', async () => {
      const response = await request(app)
        .post('/api/auth/logout')
        .set('Origin', 'https://example.com')
        .set('Authorization', `Bearer ${signAccessToken()}`);

      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(mocks.requireAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSession).not.toHaveBeenCalled();
    });

    it('rechaza el cierre Bearer cuando la sesión ya no es válida', async () => {
      mocks.requireAuthSession.mockRejectedValueOnce(
        new AuthError(401, 'UNAUTHORIZED', 'La sesión no es válida.'),
      );

      const response = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${signAccessToken()}`);

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHORIZED');
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(mocks.revokeAuthSession).not.toHaveBeenCalled();
    });

    it('rechaza el cierre cuando se supera su límite y conserva la cookie', async () => {
      mocks.consumeAuthRateLimit.mockResolvedValueOnce({
        allowed: false,
        retryAfterSeconds: 180,
      });

      const response = await request(app)
        .post('/api/auth/logout')
        .set('Origin', frontendOrigin)
        .set('Cookie', `studelyx_refresh=${validRefreshToken}`);

      expect(response.status).toBe(429);
      expect(response.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
      expect(response.headers['retry-after']).toBe('180');
      expect(response.headers['access-control-expose-headers']).toBe('Retry-After');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();

      expect(mocks.revokeAuthSessionByRefreshToken).not.toHaveBeenCalled();
    });

    it('conserva la cookie cuando no está disponible el rate limiter', async () => {
      mocks.consumeAuthRateLimit.mockRejectedValueOnce(
        new AuthError(
          503,
          'SERVICE_UNAVAILABLE',
          'El servicio de autenticación no está disponible temporalmente.',
        ),
      );

      const response = await request(app)
        .post('/api/auth/logout')
        .set('Origin', frontendOrigin)
        .set('Cookie', `studelyx_refresh=${validRefreshToken}`);

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe('SERVICE_UNAVAILABLE');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers['retry-after']).toBeUndefined();

      expect(mocks.revokeAuthSessionByRefreshToken).not.toHaveBeenCalled();
    });

    it('no confirma el cierre ni elimina la cookie si falla la revocación', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});

      mocks.revokeAuthSessionByRefreshToken.mockRejectedValueOnce(
        new Error('Detalle interno simulado de PostgreSQL'),
      );

      const response = await request(app)
        .post('/api/auth/logout')
        .set('Origin', frontendOrigin)
        .set('Cookie', `studelyx_refresh=${validRefreshToken}`);

      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe('INTERNAL_SERVER_ERROR');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.text).not.toContain('Detalle interno simulado de PostgreSQL');

      expect(mocks.revokeAuthSession).not.toHaveBeenCalled();
    });
  });

  describe('CORS', () => {
    it('debe permitir el origen autorizado del frontend', async () => {
      const response = await request(app).get('/api/health').set('Origin', frontendOrigin);

      expect(response.status).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBe(frontendOrigin);
      expect(response.headers['access-control-allow-credentials']).toBe('true');
      expect(response.headers['access-control-expose-headers']).toBe('Retry-After');
    });

    it('no expone encabezados CORS a un origen no autorizado', async () => {
      const response = await request(app).get('/api/health').set('Origin', 'https://example.com');

      expect(response.status).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBeUndefined();
      expect(response.headers['access-control-allow-credentials']).toBeUndefined();
      expect(response.headers['access-control-expose-headers']).toBeUndefined();
    });
  });
});
