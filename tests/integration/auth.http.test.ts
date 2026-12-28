import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from '../../src/modules/auth/auth.errors.js';

vi.mock('dotenv/config', () => ({}));

const mocks = vi.hoisted(() => ({
  consumeAuthRateLimit: vi.fn(),
  registerUser: vi.fn(),
  loginUser: vi.fn(),
  getCurrentUser: vi.fn(),
  verifyEmail: vi.fn(),
  sendEmailVerification: vi.fn(),
  resendEmailVerification: vi.fn(),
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

vi.mock('../../src/modules/auth/auth.register.js', () => ({
  registerUser: mocks.registerUser,
}));

vi.mock('../../src/modules/auth/auth.login.js', () => ({
  loginUser: mocks.loginUser,
  getCurrentUser: mocks.getCurrentUser,
}));

vi.mock('../../src/modules/auth/auth.email-verification.js', () => ({
  verifyEmail: mocks.verifyEmail,
  sendEmailVerification: mocks.sendEmailVerification,
  resendEmailVerification: mocks.resendEmailVerification,
}));

vi.mock('../../src/modules/auth/auth.password-reset.js', () => ({
  requestPasswordReset: mocks.requestPasswordReset,
  resetPassword: mocks.resetPassword,
}));

vi.mock('../../src/modules/auth/auth.session.js', () => ({
  refreshAuthSession: mocks.refreshAuthSession,
  requireAuthSession: mocks.requireAuthSession,
  revokeAuthSession: mocks.revokeAuthSession,
  revokeAuthSessionByRefreshToken: mocks.revokeAuthSessionByRefreshToken,
}));

const frontendOrigin = 'https://app.example.com';
const validToken = 'a'.repeat(64);
const refreshToken = 'b'.repeat(64);
const rotatedToken = 'c'.repeat(64);
const jwtSecret = 'd'.repeat(32);
const rateLimitSecret = 'e'.repeat(64);
const resetPath = '/api/auth/reset-password';

const resetInput = {
  token: validToken,
  newPassword: 'NuevaClave2026!',
};

const loginInput = {
  email: 'estudiante@example.com',
  password: 'ClaveSintetica2026!',
};

const jsonRoutes = [
  ['/api/auth/register', 'registerIp'],
  ['/api/auth/login', 'loginIp'],
  ['/api/auth/verify-email', 'verifyEmailIp'],
  ['/api/auth/resend-verification', 'resendVerificationIp'],
  ['/api/auth/forgot-password', 'forgotPasswordIp'],
  ['/api/auth/reset-password', 'resetPasswordIp'],
] as const;

let app: Express;

function expectNoBusinessCalls() {
  expect(mocks.registerUser).not.toHaveBeenCalled();
  expect(mocks.loginUser).not.toHaveBeenCalled();
  expect(mocks.verifyEmail).not.toHaveBeenCalled();
  expect(mocks.sendEmailVerification).not.toHaveBeenCalled();
  expect(mocks.resendEmailVerification).not.toHaveBeenCalled();
  expect(mocks.requestPasswordReset).not.toHaveBeenCalled();
  expect(mocks.resetPassword).not.toHaveBeenCalled();
}

function expectNoStore(response: request.Response) {
  expect(response.headers['cache-control']).toBe('no-store');
}

function expectUnsupportedMediaType(response: request.Response) {
  expect(response.status).toBe(415);
  expect(response.body).toEqual({
    error: {
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'El tipo de contenido o la codificación de la solicitud no son compatibles.',
    },
  });

  expectNoStore(response);
  expect(response.headers['set-cookie']).toBeUndefined();
}

function expectProductionCookie(response: request.Response) {
  const cookie = response.headers['set-cookie']?.[0];

  expect(cookie).toBeDefined();
  expect(cookie).toContain('studelyx_refresh=');
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('Secure');
  expect(cookie).toContain('SameSite=Lax');
  expect(cookie).toContain('Path=/api/auth');
  expect(cookie).not.toContain('Domain=');
}

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('PORT', '3000');
  vi.stubEnv('DATABASE_URL', 'postgresql://test:test@127.0.0.1:1/studelyx_test');
  vi.stubEnv('FRONTEND_URL', 'https://APP.EXAMPLE.COM:443/');
  vi.stubEnv('JWT_ACCESS_SECRET', jwtSecret);
  vi.stubEnv('AUTH_RATE_LIMIT_SECRET', rateLimitSecret);

  const application = await import('../../src/app.js');
  app = application.app;
});

beforeEach(() => {
  vi.stubEnv('JWT_ACCESS_SECRET', jwtSecret);
  vi.stubEnv('AUTH_RATE_LIMIT_SECRET', rateLimitSecret);

  mocks.consumeAuthRateLimit.mockResolvedValue({ allowed: true });
  mocks.resetPassword.mockResolvedValue(undefined);
  mocks.requestPasswordReset.mockResolvedValue(undefined);
  mocks.resendEmailVerification.mockResolvedValue(undefined);
  mocks.verifyEmail.mockResolvedValue(undefined);
  mocks.revokeAuthSessionByRefreshToken.mockResolvedValue(undefined);

  mocks.loginUser.mockResolvedValue({
    user: {
      id: 'user-1',
      email: loginInput.email,
    },
    accessToken: 'access-token-sintetico',
    expiresIn: 900,
    tokenType: 'Bearer',
    refreshToken,
    refreshExpiresAt: new Date('2035-01-01T00:00:00.000Z'),
  });

  mocks.refreshAuthSession.mockResolvedValue({
    accessToken: 'access-token-renovado',
    expiresIn: 900,
    tokenType: 'Bearer',
    refreshToken: rotatedToken,
    refreshExpiresAt: new Date('2035-01-01T00:00:00.000Z'),
  });
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe('Errores del analizador JSON', () => {
  it.each([
    ['JSON malformado', '{"token":}'],
    ['JSON truncado', '{"token":"incompleto"'],
    ['contenido no JSON', 'contenido-sintetico'],
  ])('responde 400 ante %s', async (_description, body) => {
    const response = await request(app)
      .post(resetPath)
      .set('Content-Type', 'application/json')
      .send(body);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: {
        code: 'INVALID_JSON',
        message: 'El formato de los datos enviados no es válido.',
      },
    });

    expectNoStore(response);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(mocks.consumeAuthRateLimit).not.toHaveBeenCalled();
    expectNoBusinessCalls();
  });

  it('rechaza JSON superior a 10 KB antes del rate limiting', async () => {
    const response = await request(app)
      .post(resetPath)
      .send({ token: validToken, newPassword: 'a'.repeat(11 * 1024) });

    expect(response.status).toBe(413);
    expect(response.body).toEqual({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'La solicitud supera el tamaño permitido.',
      },
    });

    expectNoStore(response);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(mocks.consumeAuthRateLimit).not.toHaveBeenCalled();
    expectNoBusinessCalls();
  });

  it('permite analizar un cuerpo de exactamente 10 KB', async () => {
    const emptyBody = JSON.stringify({ token: validToken, newPassword: '' });
    const remainingBytes = 10 * 1024 - Buffer.byteLength(emptyBody, 'utf8');
    const body = JSON.stringify({
      token: validToken,
      newPassword: 'a'.repeat(remainingBytes),
    });

    expect(Buffer.byteLength(body, 'utf8')).toBe(10 * 1024);

    const response = await request(app)
      .post(resetPath)
      .set('Content-Type', 'application/json')
      .send(body);

    // El analizador acepta el tamaño, pero Zod rechaza la contraseña.
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expectNoStore(response);
    expect(mocks.consumeAuthRateLimit).toHaveBeenCalledTimes(1);
    expect(mocks.resetPassword).not.toHaveBeenCalled();
  });

  it('rechaza un cuerpo JSON de 10 KB más un byte', async () => {
    const emptyBody = JSON.stringify({ token: validToken, newPassword: '' });
    const remainingBytes = 10 * 1024 + 1 - Buffer.byteLength(emptyBody, 'utf8');
    const body = JSON.stringify({
      token: validToken,
      newPassword: 'a'.repeat(remainingBytes),
    });

    expect(Buffer.byteLength(body, 'utf8')).toBe(10 * 1024 + 1);

    const response = await request(app)
      .post(resetPath)
      .set('Content-Type', 'application/json')
      .send(body);

    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expectNoStore(response);
    expect(mocks.consumeAuthRateLimit).not.toHaveBeenCalled();
    expectNoBusinessCalls();
  });

  it.each(['iso-8859-1', 'windows-1252'])(
    'responde 415 ante el charset no admitido %s',
    async (charset) => {
      const response = await request(app)
        .post(resetPath)
        .set('Content-Type', `application/json; charset=${charset}`)
        .send(JSON.stringify(resetInput));

      expectUnsupportedMediaType(response);
      expect(response.text).not.toContain(charset);
      expect(response.text).not.toContain(validToken);
      expect(response.text).not.toContain(resetInput.newPassword);
      expect(mocks.consumeAuthRateLimit).not.toHaveBeenCalled();
      expectNoBusinessCalls();
    },
  );

  it('responde 415 ante Content-Encoding no admitido', async () => {
    const response = await request(app)
      .post(resetPath)
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'codificacion-sintetica')
      .send(JSON.stringify(resetInput));

    expectUnsupportedMediaType(response);
    expect(response.text).not.toContain('codificacion-sintetica');
    expect(response.text).not.toContain(validToken);
    expect(response.text).not.toContain(resetInput.newPassword);
    expect(mocks.consumeAuthRateLimit).not.toHaveBeenCalled();
    expectNoBusinessCalls();
  });

  it('no registra ni devuelve el contenido privado de un JSON incorrecto', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const privateValue = 'valor-sintetico-privado';

    const response = await request(app)
      .post(resetPath)
      .set('Content-Type', 'application/json')
      .send(`{"token":"${privateValue}",`);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_JSON');
    expect(response.text).not.toContain(privateValue);
    expect(errorLog).not.toHaveBeenCalled();
    expectNoStore(response);
  });
});

describe('Content-Type en endpoints que reciben JSON', () => {
  it.each(jsonRoutes)(
    '%s rechaza text/plain después de consumir el límite por IP',
    async (path, policy) => {
      const response = await request(app)
        .post(path)
        .set('Content-Type', 'text/plain')
        .send('contenido-sintetico');

      expectUnsupportedMediaType(response);
      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith(policy, [
        expect.any(String),
      ]);
      expectNoBusinessCalls();
    },
  );

  it.each(jsonRoutes)('%s rechaza un formulario URL encoded', async (path, policy) => {
    const response = await request(app)
      .post(path)
      .type('form')
      .send({ email: 'estudiante@example.com' });

    expectUnsupportedMediaType(response);
    expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith(policy, [
      expect.any(String),
    ]);
    expectNoBusinessCalls();
  });

  it.each(jsonRoutes)(
    '%s conserva VALIDATION_ERROR cuando no se envía cuerpo',
    async (path, policy) => {
      const response = await request(app).post(path);

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expectNoStore(response);
      expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith(policy, [
        expect.any(String),
      ]);
      expectNoBusinessCalls();
    },
  );

  it('rechaza un cuerpo presente sin Content-Type', async () => {
    const response = await request(app)
      .post(resetPath)
      .send(JSON.stringify(resetInput))
      .unset('Content-Type');

    expectUnsupportedMediaType(response);
    expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('resetPasswordIp', [
      expect.any(String),
    ]);
    expectNoBusinessCalls();
  });

  it('acepta application/json con charset UTF-8', async () => {
    const response = await request(app)
      .post(resetPath)
      .set('Content-Type', 'application/json; charset=utf-8')
      .send(JSON.stringify(resetInput));

    expect(response.status).toBe(200);
    expect(response.body.data.passwordReset).toBe(true);
    expectNoStore(response);
    expect(mocks.resetPassword).toHaveBeenCalledExactlyOnceWith(
      resetInput.token,
      resetInput.newPassword,
    );
  });

  it('rechaza application/xml', async () => {
    const response = await request(app)
      .post(resetPath)
      .set('Content-Type', 'application/xml')
      .send('<data>privado</data>');

    expectUnsupportedMediaType(response);
    expectNoBusinessCalls();
  });

  it('rechaza application/json-patch+json', async () => {
    const response = await request(app)
      .post(resetPath)
      .set('Content-Type', 'application/json-patch+json')
      .send(JSON.stringify(resetInput));

    expectUnsupportedMediaType(response);
    expectNoBusinessCalls();
  });
});

describe('Orden del rate limiting', () => {
  it('mantiene HTTP 429 antes de comprobar Content-Type', async () => {
    mocks.consumeAuthRateLimit.mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 120,
    });

    const response = await request(app)
      .post(resetPath)
      .set('Content-Type', 'text/plain')
      .send('contenido-sintetico');

    expect(response.status).toBe(429);
    expect(response.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(response.headers['retry-after']).toBe('120');
    expectNoStore(response);
    expect(response.headers['set-cookie']).toBeUndefined();
    expectNoBusinessCalls();
  });

  it('mantiene HTTP 503 antes de comprobar Content-Type', async () => {
    mocks.consumeAuthRateLimit.mockRejectedValueOnce(
      new AuthError(
        503,
        'SERVICE_UNAVAILABLE',
        'El servicio de autenticación no está disponible temporalmente.',
      ),
    );

    const response = await request(app)
      .post(resetPath)
      .set('Content-Type', 'text/plain')
      .send('contenido-sintetico');

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expectNoStore(response);
    expect(response.headers['retry-after']).toBeUndefined();
    expect(response.headers['set-cookie']).toBeUndefined();
    expectNoBusinessCalls();
  });

  it('un JSON malformado no alcanza un rate limiter agotado', async () => {
    mocks.consumeAuthRateLimit.mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 300,
    });

    const response = await request(app)
      .post(resetPath)
      .set('Content-Type', 'application/json')
      .send('{"token":');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_JSON');
    expectNoStore(response);
    expect(mocks.consumeAuthRateLimit).not.toHaveBeenCalled();
    expectNoBusinessCalls();
  });

  it('un Content-Type incorrecto no consume límites adicionales de correo', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify(loginInput));

    expectUnsupportedMediaType(response);
    expect(mocks.consumeAuthRateLimit).toHaveBeenCalledExactlyOnceWith('loginIp', [
      expect.any(String),
    ]);
    expect(mocks.loginUser).not.toHaveBeenCalled();
  });
});

describe('Mensajes seguros de validación', () => {
  it('no refleja nombres ni valores de propiedades adicionales', async () => {
    const privateKey = 'campo-privado-sintetico';
    const privateValue = 'valor-privado-sintetico';

    const response = await request(app)
      .post(resetPath)
      .send({ ...resetInput, [privateKey]: privateValue });

    expect(response.status).toBe(400);
    expect(response.body.error).toEqual({
      code: 'VALIDATION_ERROR',
      message: 'Revisa los datos enviados.',
      details: [
        {
          field: '',
          message: 'La solicitud contiene propiedades no permitidas.',
        },
      ],
    });

    expect(response.text).not.toContain(privateKey);
    expect(response.text).not.toContain(privateValue);
    expect(response.text).not.toContain(resetInput.token);
    expect(response.text).not.toContain(resetInput.newPassword);
    expectNoStore(response);
    expectNoBusinessCalls();
  });

  it.each(['studelyxwallet1234', resetInput.newPassword + '\ud800'])(
    'rechaza la contraseña de restablecimiento sin revelar datos (caso %#)',
    async (newPassword) => {
      const response = await request(app).post(resetPath).send({ token: validToken, newPassword });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.details).toContainEqual(
        expect.objectContaining({ field: 'newPassword' }),
      );
      expect(response.text).not.toContain(validToken);
      expect(response.text).not.toContain(JSON.stringify(newPassword).slice(1, -1));
      expect(response.headers['set-cookie']).toBeUndefined();
      expectNoBusinessCalls();
    },
  );

  it('conserva el mensaje personalizado de contraseña corta', async () => {
    const response = await request(app)
      .post(resetPath)
      .send({ token: validToken, newPassword: '1234567' });

    expect(response.status).toBe(400);
    expect(response.body.error.details).toContainEqual({
      field: 'newPassword',
      message: 'La contraseña debe tener al menos 15 caracteres.',
    });

    expect(response.text).not.toContain('1234567');
    expectNoBusinessCalls();
  });

  it('conserva el mensaje personalizado de correo inválido', async () => {
    const response = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'correo-invalido' });

    expect(response.status).toBe(400);
    expect(response.body.error.details).toContainEqual({
      field: 'email',
      message: 'Escribe un correo electrónico válido.',
    });
    expectNoBusinessCalls();
  });

  it('presenta un mensaje controlado para un campo ausente', async () => {
    const response = await request(app).post(resetPath).send({ token: validToken });

    expect(response.status).toBe(400);
    expect(response.body.error.details).toContainEqual({
      field: 'newPassword',
      message: 'Este campo es obligatorio.',
    });
    expectNoBusinessCalls();
  });

  it('presenta un mensaje controlado para un tipo incorrecto', async () => {
    const response = await request(app)
      .post(resetPath)
      .send({ token: 12345, newPassword: resetInput.newPassword });

    expect(response.status).toBe(400);
    expect(response.body.error.details).toContainEqual({
      field: 'token',
      message: 'El tipo de dato enviado no es válido.',
    });
    expectNoBusinessCalls();
  });

  it('presenta un mensaje controlado cuando el cuerpo es un arreglo', async () => {
    const response = await request(app).post(resetPath).send([resetInput]);

    expect(response.status).toBe(400);
    expect(response.body.error.details).toContainEqual({
      field: '',
      message: 'El cuerpo de la solicitud debe ser un objeto JSON.',
    });
    expectNoBusinessCalls();
  });

  it('conserva el mensaje personalizado de formato de verificación', async () => {
    const response = await request(app)
      .post('/api/auth/verify-email')
      .send({ token: 'formato-incorrecto' });

    expect(response.status).toBe(400);
    expect(response.body.error.details).toContainEqual({
      field: 'token',
      message: 'El enlace de verificación no tiene un formato válido.',
    });
    expectNoBusinessCalls();
  });
});

describe('Cache-Control anticipado', () => {
  it('protege la respuesta 401 de /me antes de alcanzar el controlador', async () => {
    const response = await request(app).get('/api/auth/me');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expectNoStore(response);
    expect(mocks.getCurrentUser).not.toHaveBeenCalled();
  });

  it('protege el rechazo de un Bearer inválido en /me', async () => {
    const response = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer token-invalido');

    expect(response.status).toBe(401);
    expectNoStore(response);
    expect(mocks.getCurrentUser).not.toHaveBeenCalled();
  });

  it('protege el error de configuración JWT en /me', async () => {
    vi.stubEnv('JWT_ACCESS_SECRET', 'incorrecto');

    const response = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer token-sintetico');

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('AUTH_UNAVAILABLE');
    expectNoStore(response);
  });

  it('protege también rutas inexistentes bajo el prefijo de autenticación', async () => {
    const response = await request(app).get('/api/auth/ruta-inexistente');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('ROUTE_NOT_FOUND');
    expectNoStore(response);
  });

  it('no aplica la política de autenticación a health', async () => {
    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBeUndefined();
  });

  it('mantiene el error 500 para fallos internos posteriores al analizador', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const internalError = Object.assign(new Error('detalle-privado'), {
      status: 400,
      type: 'entity.parse.failed',
    });

    mocks.resetPassword.mockRejectedValueOnce(internalError);

    const response = await request(app).post(resetPath).send(resetInput);

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expectNoStore(response);
    expect(response.text).not.toContain('detalle-privado');
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain('detalle-privado');
  });
});

describe('CORS y preflight', () => {
  it('acepta el preflight autorizado para una solicitud JSON', async () => {
    const response = await request(app)
      .options(resetPath)
      .set('Origin', frontendOrigin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Content-Type');

    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe(frontendOrigin);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers['access-control-allow-methods']).toContain('POST');
    expect(response.headers['access-control-allow-headers']).toContain('Content-Type');
    expect(response.headers.vary).toContain('Origin');
    expectNoStore(response);
    expect(mocks.consumeAuthRateLimit).not.toHaveBeenCalled();
    expectNoBusinessCalls();
  });

  it('acepta el preflight autorizado con Authorization', async () => {
    const response = await request(app)
      .options('/api/auth/me')
      .set('Origin', frontendOrigin)
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'Authorization');

    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe(frontendOrigin);
    expect(response.headers['access-control-allow-headers']).toContain('Authorization');
    expectNoStore(response);
    expect(mocks.requireAuthSession).not.toHaveBeenCalled();
  });

  it.each([
    'https://otro.example.com',
    'https://app.example.com.ejemplo.invalid',
    'http://app.example.com',
    'null',
  ])('rechaza el preflight del origen %s', async (origin) => {
    const response = await request(app)
      .options(resetPath)
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'POST');

    expect(response.status).toBe(403);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
    expectNoStore(response);
    expect(mocks.consumeAuthRateLimit).not.toHaveBeenCalled();
  });

  it('rechaza OPTIONS sin Origin', async () => {
    const response = await request(app).options(resetPath);

    expect(response.status).toBe(403);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expectNoStore(response);
  });

  it('expone Retry-After al frontend autorizado', async () => {
    mocks.consumeAuthRateLimit.mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 180,
    });

    const response = await request(app)
      .post(resetPath)
      .set('Origin', frontendOrigin)
      .send(resetInput);

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('180');
    expect(response.headers['access-control-allow-origin']).toBe(frontendOrigin);
    expect(response.headers['access-control-expose-headers']).toContain('Retry-After');
    expectNoStore(response);
  });

  it('conserva CORS en errores anteriores al controlador', async () => {
    const response = await request(app)
      .post(resetPath)
      .set('Origin', frontendOrigin)
      .set('Content-Type', 'application/json')
      .send('{"token":');

    expect(response.status).toBe(400);
    expect(response.headers['access-control-allow-origin']).toBe(frontendOrigin);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers.vary).toContain('Origin');
    expectNoStore(response);
  });

  it('no expone CORS a un origen no autorizado en una respuesta ordinaria', async () => {
    const response = await request(app)
      .post(resetPath)
      .set('Origin', 'https://otro.example.com')
      .send({});

    expect(response.status).toBe(400);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
    expect(response.headers['access-control-expose-headers']).toBeUndefined();
    expect(response.headers.vary).toContain('Origin');
  });
});

describe('Cookies y autenticación en producción', () => {
  it('establece una cookie Secure y SameSite=Lax durante el login', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .set('Origin', frontendOrigin)
      .send(loginInput);

    expect(response.status).toBe(200);
    expectProductionCookie(response);
    expectNoStore(response);
    expect(response.text).not.toContain(refreshToken);
    expect(response.body.data).not.toHaveProperty('refreshToken');
  });

  it('permite refresh sin cuerpo y sin Content-Type', async () => {
    const response = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', frontendOrigin)
      .set('Cookie', `studelyx_refresh=${refreshToken}`);

    expect(response.status).toBe(200);
    expectProductionCookie(response);
    expectNoStore(response);
    expect(response.headers['set-cookie']?.[0]).toContain(`studelyx_refresh=${rotatedToken}`);
    expect(response.text).not.toContain(rotatedToken);
    expect(mocks.refreshAuthSession).toHaveBeenCalledExactlyOnceWith(
      refreshToken,
      expect.any(Object),
    );
  });

  it('permite logout mediante cookie sin cuerpo y sin Content-Type', async () => {
    const response = await request(app)
      .post('/api/auth/logout')
      .set('Origin', frontendOrigin)
      .set('Cookie', `studelyx_refresh=${refreshToken}`);

    expect(response.status).toBe(204);
    expectProductionCookie(response);
    expectNoStore(response);
    expect(response.headers['set-cookie']?.[0]).toContain('studelyx_refresh=;');
    expect(mocks.revokeAuthSessionByRefreshToken).toHaveBeenCalledExactlyOnceWith(refreshToken);
  });

  it('conserva el ámbito de la cookie al eliminarla tras un refresh inválido', async () => {
    const response = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', frontendOrigin)
      .set('Cookie', 'studelyx_refresh=invalido');

    expect(response.status).toBe(401);
    expectProductionCookie(response);
    expectNoStore(response);
    expect(response.headers['set-cookie']?.[0]).toContain('studelyx_refresh=;');
    expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
  });

  it.each(['/api/auth/refresh', '/api/auth/logout'])(
    '%s rechaza una cookie sin Origin autorizado',
    async (path) => {
      const response = await request(app)
        .post(path)
        .set('Cookie', `studelyx_refresh=${refreshToken}`);

      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
      expectNoStore(response);
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
      expect(mocks.revokeAuthSessionByRefreshToken).not.toHaveBeenCalled();
    },
  );

  it('un error de JSON durante refresh conserva la cookie existente', async () => {
    const response = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', frontendOrigin)
      .set('Cookie', `studelyx_refresh=${refreshToken}`)
      .set('Content-Type', 'application/json')
      .send('{"dato":');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_JSON');
    expectNoStore(response);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(mocks.refreshAuthSession).not.toHaveBeenCalled();
  });

  it('el restablecimiento no modifica cookies en producción', async () => {
    const response = await request(app)
      .post(resetPath)
      .set('Origin', frontendOrigin)
      .set('Cookie', `studelyx_refresh=${refreshToken}`)
      .send(resetInput);

    expect(response.status).toBe(200);
    expectNoStore(response);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.body.data).not.toHaveProperty('accessToken');
    expect(response.body.data).not.toHaveProperty('refreshToken');
  });
});

describe('Disponibilidad independiente de servicios', () => {
  it('rechaza login si JWT reutiliza el secreto del rate limiter', async () => {
    vi.stubEnv('JWT_ACCESS_SECRET', rateLimitSecret);

    const response = await request(app)
      .post('/api/auth/login')
      .set('Origin', frontendOrigin)
      .send(loginInput);

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('AUTH_UNAVAILABLE');
    expectNoStore(response);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.text).not.toContain(rateLimitSecret);
    expect(mocks.loginUser).not.toHaveBeenCalled();
  });

  it('mantiene reset-password disponible cuando JWT contiene solo espacios', async () => {
    vi.stubEnv('JWT_ACCESS_SECRET', ' '.repeat(32));

    const response = await request(app).post(resetPath).send(resetInput);

    expect(response.status).toBe(200);
    expectNoStore(response);
    expect(mocks.resetPassword).toHaveBeenCalledExactlyOnceWith(
      resetInput.token,
      resetInput.newPassword,
    );
  });

  it('mantiene logout mediante cookie cuando el secreto JWT es inválido', async () => {
    vi.stubEnv('JWT_ACCESS_SECRET', ' '.repeat(32));

    const response = await request(app)
      .post('/api/auth/logout')
      .set('Origin', frontendOrigin)
      .set('Cookie', `studelyx_refresh=${refreshToken}`);

    expect(response.status).toBe(204);
    expectProductionCookie(response);
    expectNoStore(response);
    expect(mocks.revokeAuthSessionByRefreshToken).toHaveBeenCalledExactlyOnceWith(refreshToken);
  });
});
