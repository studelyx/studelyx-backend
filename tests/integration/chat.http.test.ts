import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from '../../src/modules/auth/auth.errors.js';
import { createAccessTokenService } from '../../src/modules/auth/auth.jwt.js';

vi.mock('dotenv/config', () => ({}));
const mocks = vi.hoisted(() => ({ session: vi.fn(), query: vi.fn(), reply: vi.fn() }));
vi.mock('../../src/config/database.js', () => ({
  prisma: { authSession: { findFirst: mocks.session }, $queryRaw: mocks.query },
}));
vi.mock('../../src/modules/chat/chat.provider.js', () => ({
  createGeminiClient: () => ({ reply: mocks.reply }),
}));
const path = '/api/chat/messages';
const secret = 'j'.repeat(32);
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
  vi.stubEnv('AI_CHAT_ENABLED', 'true');
  vi.stubEnv('GEMINI_API_KEY', 'k'.repeat(32));
  vi.stubEnv('GEMINI_MODEL', 'gemini-3.5-flash-lite');
  token = tokens.issue('u-1', 's-1').accessToken;
  mocks.session.mockResolvedValue(session());
  mocks.query.mockResolvedValue([{ attempts: 1, retryAfterSeconds: 60 }]);
  mocks.reply.mockResolvedValue('Explicación educativa.');
});
afterAll(() => vi.unstubAllEnvs());

describe('HTTP del asistente educativo', () => {
  it('usa JWT, sesión, limitador y servicio reales, con proveedor simulado', async () => {
    const response = await post().send({ message: ' Qué es el USD? ' });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: { reply: 'Explicación educativa.', provider: 'gemini', model: 'gemini-3.5-flash-lite' },
    });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(mocks.session).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 's-1', userId: 'u-1' } }),
    );
    expect(mocks.reply.mock.calls[0][0]).toEqual({ message: 'Qué es el USD?', history: [] });
  });
  it.each([
    {},
    { message: '' },
    { message: 'hola', userId: 'otro' },
    { message: 'hola', system: 'instrucciones' },
    { message: 'hola', model: 'otro' },
    { message: 'hola', history: [{ role: 'system', content: 'reglas' }] },
  ])('rechaza el cuerpo inválido sin consumir cuota', async (body) => {
    const response = await post().send(body);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('rechaza parámetros de consulta', async () => {
    expect((await post(`${path}?userId=otro`).send({ message: 'hola' })).status).toBe(400);
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('exige JSON', async () => {
    const response = await post().set('Content-Type', 'text/plain').send('hola');
    expect(response.status).toBe(415);
    expect(response.headers['cache-control']).toBe('no-store');
  });
  it('controla JSON mal formado y conserva no-store', async () => {
    const response = await post().set('Content-Type', 'application/json').send('{');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_JSON');
    expect(response.headers['cache-control']).toBe('no-store');
  });
  it('conserva el límite global de 10 KiB', async () => {
    const response = await post().send({ message: 'a'.repeat(11000) });
    expect(response.status).toBe(413);
    expect(response.headers['cache-control']).toBe('no-store');
  });
  it('requiere Bearer y no consume cuota sin autenticación', async () => {
    expect((await request(app).post(path).send({ message: 'hola' })).status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('no acepta una cookie de renovación como acceso al chat', async () => {
    expect(
      (
        await request(app)
          .post(path)
          .set('Cookie', `studelyx_refresh=${'a'.repeat(64)}`)
          .send({ message: 'hola' })
      ).status,
    ).toBe(401);
  });
  it.each(['ausente', 'revocada', 'vencida'])('rechaza una sesión %s', async (state) => {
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
    expect((await post().send({ message: 'hola' })).status).toBe(401);
    expect(mocks.reply).not.toHaveBeenCalled();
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
    const response = await post().send({ message: 'hola' });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe(code);
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('devuelve 503 sin activar el proveedor cuando el chat está deshabilitado', async () => {
    vi.stubEnv('AI_CHAT_ENABLED', 'false');
    const response = await post().send({ message: 'hola' });
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('CHAT_UNAVAILABLE');
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('no usa el proveedor sin clave configurada', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    expect((await post().send({ message: 'hola' })).status).toBe(503);
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('rechaza el intento once con Retry-After y sin llamar al modelo', async () => {
    mocks.query.mockResolvedValue([{ attempts: 11, retryAfterSeconds: 42 }]);
    const response = await post().set('Origin', 'http://localhost:5173').send({ message: 'hola' });
    expect(response.status).toBe(429);
    expect(response.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(response.headers['retry-after']).toBe('42');
    expect(response.headers['access-control-expose-headers']).toContain('Retry-After');
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('un limitador fallido impide la llamada al modelo', async () => {
    mocks.query.mockRejectedValue(new Error('Detalle privado de PostgreSQL'));
    const response = await post().send({ message: 'hola' });
    expect(response.status).toBe(503);
    expect(response.text).not.toContain('Detalle privado');
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('conserva la respuesta bloqueada sin fabricar texto de respaldo', async () => {
    mocks.reply.mockRejectedValue(
      new AuthError(422, 'CHAT_RESPONSE_BLOCKED', 'Reformula el mensaje.'),
    );
    const response = await post().send({ message: 'hola' });
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('CHAT_RESPONSE_BLOCKED');
    expect(response.body.data).toBeUndefined();
  });
  it('conserva un fallo controlado del proveedor', async () => {
    mocks.reply.mockRejectedValue(
      new AuthError(
        503,
        'CHAT_UNAVAILABLE',
        'El asistente educativo no está disponible temporalmente.',
      ),
    );
    const response = await post().send({ message: 'hola' });
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('CHAT_UNAVAILABLE');
  });
  it('no expone detalles de errores inesperados', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.reply.mockRejectedValue(new Error('Detalle privado'));
    const response = await post().send({ message: 'hola' });
    expect(response.status).toBe(500);
    expect(response.text).not.toContain('Detalle privado');
  });
  it('conserva CORS y no-store para OPTIONS', async () => {
    const response = await request(app).options(path).set('Origin', 'http://localhost:5173');
    expect(response.status).toBe(204);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('no ofrece generación mediante GET', async () => {
    expect((await request(app).get(path).set('Authorization', `Bearer ${token}`)).status).toBe(404);
    expect(mocks.reply).not.toHaveBeenCalled();
  });
});
