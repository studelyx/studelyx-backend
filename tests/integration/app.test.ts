import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { AuthError } from '../../src/modules/auth/auth.errors.js';
import type { AuthRateLimitPolicy } from '../../src/modules/auth/auth.rate-limit.js';

const mocks = vi.hoisted(() => ({
  consumeAuthRateLimit: vi.fn(),
  loginUser: vi.fn(),
  verifyEmail: vi.fn(),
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
  verifyEmail: mocks.verifyEmail,
}));

describe('Studelyx Backend API', () => {
  let app: Express;

  const validLoginInput = {
    email: 'estudiante@example.com',
    password: 'UnaClaveLarga2026!',
  };

  const validVerificationToken = 'a'.repeat(64);

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://test:test@127.0.0.1:1/studelyx_test');

    vi.stubEnv('FRONTEND_URL', 'http://localhost:5173');
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('INITIAL_USD_BALANCE', '');
    vi.stubEnv('JWT_ACCESS_SECRET', 'a'.repeat(32));

    const application = await import('../../src/app.js');

    app = application.app;
  });

  beforeEach(() => {
    mocks.consumeAuthRateLimit.mockResolvedValue({
      allowed: true,
    });

    mocks.verifyEmail.mockResolvedValue(undefined);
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

  describe('CORS', () => {
    it('debe permitir el origen autorizado del frontend', async () => {
      const response = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');

      expect(response.status).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    });
  });
});
